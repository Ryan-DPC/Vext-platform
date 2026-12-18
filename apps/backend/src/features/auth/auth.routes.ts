import { allowShared, clientIp } from '../../utils/rateLimit';
import { t, Elysia } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { JWT_SECRET } from '../../config/jwt';
import { Users, UserModel, sendPushToUsers } from '@vext/database';
import { pickDefaultAvatarUrl } from '../users/defaultAvatar';
import { sendWelcomeNotifications } from '../notifications/welcome';
import { verifySubmittedCode } from '../../services/mailer.service';
import {
    checkVerificationStatus,
    confirmVerificationToken,
    issueVerificationLink,
    type IssuedVerification
} from '../../services/emailVerification.service';
import { sanitizeAuthUser } from './qr-auth.service';
import { renderVerifyConfirmPage, renderVerifyResultPage } from './verifyEmailPages';
import {
    changeUserPassword,
    PASSWORD_MAX_LENGTH,
    PASSWORD_MIN_LENGTH,
    type ChangePasswordErrorCode
} from './change-password.service';

/** Sends a confirmation link; returns what the requesting device needs to wait for the click. */
async function sendLinkFor(user: { id: any; email: string; username: string }): Promise<IssuedVerification | null> {
    try {
        return await issueVerificationLink(user);
    } catch (err) {
        console.error('[VEXT Auth] Erreur lors de l\'envoi du lien de vérification:', err);
        return null;
    }
}

const CHANGE_PASSWORD_ERRORS: Record<ChangePasswordErrorCode, { status: number; message: string }> = {
    no_password: { status: 400, message: 'Ce compte n\'a pas de mot de passe défini.' },
    wrong_current_password: { status: 400, message: 'Le mot de passe actuel est incorrect.' },
    too_short: { status: 400, message: 'Le nouveau mot de passe doit comporter au moins 8 caractères.' },
    too_long: { status: 400, message: 'Le nouveau mot de passe est trop long.' },
    same_as_current: { status: 400, message: 'Le nouveau mot de passe doit être différent de l\'actuel.' }
};

const passwordStore = {
    findPasswordHash: async (userId: string): Promise<string | null> => {
        const doc = await UserModel.findById(userId, { password: 1 }).lean();
        return (doc as any)?.password || null;
    },
    savePasswordHash: async (userId: string, hash: string): Promise<void> => {
        await UserModel.updateOne({ _id: userId }, { $set: { password: hash } });
    }
};

const HTML_HEADERS = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY'
};

export const authRoutes = new Elysia({ prefix: '/api/auth' })
    .use(jwt({
        name: 'jwt',
        secret: JWT_SECRET
    }))
    .post('/register', async ({ body, set, headers }) => {
        if (!(await allowShared(`register:${clientIp(headers)}`, 10, 60 * 60_000))) {
            set.status = 429;
            return { success: false, message: 'Trop de tentatives. Réessayez plus tard.' };
        }
        const { username, email, password, tag } = body as any;

        if (!tag || !/^[a-zA-Z0-9]{3,4}$/.test(tag)) {
            set.status = 400;
            return { success: false, message: 'Le tag doit comporter entre 3 et 4 caractères alphanumériques.' };
        }

        const fullUsername = `${username}#${tag}`;
        const cleanEmail = email.toLowerCase().trim();

        // Parallel checks
        const [existingUser, existingEmail] = await Promise.all([
            Users.getUserByUsername(fullUsername),
            Users.getUserByEmail(cleanEmail)
        ]);

        if (existingUser) {
            set.status = 409;
            return { success: false, message: 'Ce nom d\'utilisateur avec ce tag est déjà pris.' };
        }
        if (existingEmail) {
            set.status = 409;
            return { success: false, message: 'Cette adresse e-mail est déjà utilisée.' };
        }

        const profile_pic = pickDefaultAvatarUrl();

        const hashedPassword = await Bun.password.hash(password, { algorithm: 'bcrypt', cost: 10 });
        const newUser = await Users.createUser({
            username: fullUsername,
            email: cleanEmail,
            password: hashedPassword,
            profile_pic,
            is_verified: false
        } as any);

        void sendWelcomeNotifications(String(newUser.id));

        // Lien « Confirmer mon adresse » par e-mail ; cet appareil attend le clic.
        const verification = await sendLinkFor({ id: newUser.id, email: cleanEmail, username: fullUsername });

        return {
            success: true,
            requiresVerification: true,
            email: cleanEmail,
            ...(verification ?? {}),
            message: verification
                ? 'Compte créé ! Ouvrez le lien envoyé à votre adresse e-mail pour l\'activer.'
                : 'Compte créé, mais l\'e-mail n\'a pas pu être envoyé. Demandez un nouveau lien.'
        };
    }, {
        body: t.Object({
            username: t.String({ minLength: 2, maxLength: 32 }),
            email: t.String({ format: 'email' }),
            password: t.String({ minLength: PASSWORD_MIN_LENGTH, maxLength: PASSWORD_MAX_LENGTH }),
            tag: t.String({ minLength: 3, maxLength: 4 })
        })
    })
    .post('/login', async ({ body, jwt, set, headers }) => {
        const { username: identifier, password } = body as any;
        if (!(await allowShared(`login:${clientIp(headers)}:${String(identifier).toLowerCase()}`, 10, 15 * 60_000))) {
            set.status = 429;
            return { success: false, message: 'Trop de tentatives de connexion. Réessayez dans quelques minutes.' };
        }

        let user: any;
        if (identifier.includes('@')) {
            user = await Users.getUserByEmail(identifier.toLowerCase().trim());
        } else {
            if (identifier.includes('#')) {
                user = await Users.getUserByUsername(identifier);
            } else {
                user = await Users.getUserByBaseUsername(identifier);
            }
        }

        if (!user) {
            set.status = 401;
            return { success: false, message: 'Identifiants invalides.' };
        }

        if (!user.password) {
            set.status = 400;
            return { success: false, message: 'Ce compte n\'a pas de mot de passe défini.' };
        }

        const isPasswordValid = await Bun.password.verify(password, user.password);
        if (!isPasswordValid) {
            set.status = 401;
            return { success: false, message: 'Identifiants invalides.' };
        }

        // Vérification de l'email : Si le compte n'a pas encore validé son e-mail
        if (user.is_verified === false) {
            // The password was right, so this device may wait for the click and sign in by itself.
            const verification = await sendLinkFor({ id: user.id, email: user.email, username: user.username });

            set.status = 403;
            return {
                success: false,
                requiresVerification: true,
                email: user.email,
                ...(verification ?? {}),
                message: 'Veuillez confirmer votre adresse e-mail. Un nouveau lien vous a été envoyé.'
            };
        }

        const token = await jwt.sign({
            id: user.id,
            username: user.username,
            isAdmin: user.isAdmin
        });

        // Security alert on the user's phones (the device signing in has no push token yet).
        void sendPushToUsers([String(user.id)], { kind: 'new-login' });

        return {
            success: true,
            token,
            user: sanitizeAuthUser(user)
        };
    }, {
        body: t.Object({
            username: t.String(),
            password: t.String()
        })
    })
    .post('/verify-code', async ({ body, jwt, set, headers }) => {
        const { email, code, purpose } = body as any;
        if (!(await allowShared(`verify:${clientIp(headers)}:${String(email).toLowerCase()}`, 10, 15 * 60_000))) {
            set.status = 429;
            return { success: false, message: 'Trop de tentatives. Réessayez dans quelques minutes.' };
        }

        if (!email || !code || String(code).length !== 6) {
            set.status = 400;
            return { success: false, message: 'Veuillez fournir une adresse e-mail et un code valide à 6 chiffres.' };
        }

        const result = await verifySubmittedCode(email, code, purpose || 'email_verify');
        if (!result.success) {
            set.status = 400;
            return { success: false, message: result.message };
        }

        // Valider l'utilisateur en base
        await UserModel.updateOne({ _id: result.userId }, { $set: { is_verified: true } });
        const user = await UserModel.findById(result.userId).lean();

        if (!user) {
            set.status = 404;
            return { success: false, message: 'Utilisateur introuvable.' };
        }

        const token = await jwt.sign({
            id: (user as any)._id.toString(),
            username: user.username,
            isAdmin: user.isAdmin
        });

        return {
            success: true,
            message: 'Votre adresse e-mail a été vérifiée avec succès !',
            token,
            user: sanitizeAuthUser({ ...user, id: (user as any)._id.toString() })
        };
    }, {
        body: t.Object({
            email: t.String(),
            code: t.String(),
            purpose: t.Optional(t.String())
        })
    })
    .post('/resend-code', async ({ body, set, headers }) => {
        if (!(await allowShared(`resend:${clientIp(headers)}`, 5, 15 * 60_000))) {
            set.status = 429;
            return { success: false, message: 'Trop de demandes. Réessayez plus tard.' };
        }
        const { email, purpose } = body as any;

        if (!email) {
            set.status = 400;
            return { success: false, message: 'Adresse e-mail requise.' };
        }

        const user = await Users.getUserByEmail(email.toLowerCase().trim());
        if (!user) {
            set.status = 404;
            return { success: false, message: 'Aucun compte associé à cette adresse e-mail.' };
        }

        if (purpose && purpose !== 'email_verify') {
            set.status = 400;
            return { success: false, message: 'Type de demande non pris en charge.' };
        }
        if (user.is_verified !== false) {
            return { success: true, alreadyVerified: true, message: 'Cette adresse e-mail est déjà confirmée.' };
        }

        // No poll secret here: this route is not authenticated, so it only re-sends the e-mail.
        const sent = await sendLinkFor({ id: user.id, email: user.email, username: user.username });
        if (!sent) {
            set.status = 500;
            return { success: false, message: 'Erreur lors de l\'envoi de l\'e-mail. Réessayez plus tard.' };
        }
        return {
            success: true,
            message: 'Un nouveau lien de confirmation vous a été envoyé par e-mail.'
        };
    }, {
        body: t.Object({
            email: t.String(),
            purpose: t.Optional(t.String())
        })
    })
    .post('/verification-status', async ({ body, jwt, set, headers }) => {
        if (!(await allowShared(`verify-status:${clientIp(headers)}`, 240, 5 * 60_000))) {
            set.status = 429;
            return { success: false, message: 'Trop de requêtes. Réessayez dans un instant.' };
        }

        const result = await checkVerificationStatus(body.verificationId, body.pollSecret);
        if (result.status === 'invalid') {
            set.status = 404;
            return { success: false, status: 'invalid', message: 'Demande de vérification introuvable.' };
        }
        if (result.status !== 'verified') {
            return { success: true, status: result.status };
        }

        const doc = await UserModel.findById(result.userId).lean();
        const user = sanitizeAuthUser(doc ? { ...doc, id: String((doc as any)._id) } : null);
        if (!user) {
            set.status = 404;
            return { success: false, status: 'invalid', message: 'Utilisateur introuvable.' };
        }

        const token = await jwt.sign({
            id: user.id,
            username: user.username,
            isAdmin: Boolean(user.isAdmin)
        });
        return { success: true, status: 'verified', token, user };
    }, {
        body: t.Object({
            verificationId: t.String({ minLength: 1, maxLength: 64 }),
            pollSecret: t.String({ minLength: 1, maxLength: 128 })
        })
    })
    .post('/change-password', async ({ body, jwt, set, headers }) => {
        const auth = headers['authorization'];
        const payload = auth?.startsWith('Bearer ') ? await jwt.verify(auth.slice(7)) : false;
        if (!payload || !payload.id) {
            set.status = 401;
            return { success: false, message: 'Unauthorized' };
        }
        const userId = String(payload.id);

        if (!(await allowShared(`change-password:${userId}`, 5, 15 * 60_000))) {
            set.status = 429;
            return { success: false, message: 'Trop de tentatives. Réessayez dans quelques minutes.' };
        }

        const result = await changeUserPassword(userId, body.currentPassword, body.newPassword, passwordStore);
        if (!result.ok) {
            const error = CHANGE_PASSWORD_ERRORS[result.code];
            set.status = error.status;
            return { success: false, code: result.code, message: error.message };
        }
        return { success: true, message: 'Mot de passe modifié.' };
    }, {
        body: t.Object({
            currentPassword: t.String({ minLength: 1, maxLength: PASSWORD_MAX_LENGTH }),
            newPassword: t.String({ minLength: 1, maxLength: PASSWORD_MAX_LENGTH })
        })
    })
    // Page opened from the e-mail. GET only shows a button, so mail scanners that prefetch
    // links don't confirm the address on the user's behalf.
    .get('/verify-email', ({ query }) => {
        const token = String(query.token || '');
        return new Response(token ? renderVerifyConfirmPage(token) : renderVerifyResultPage('invalid'), {
            headers: HTML_HEADERS
        });
    }, {
        query: t.Object({ token: t.Optional(t.String()) })
    })
    .post('/verify-email', async ({ body, headers }) => {
        const token = String((body as any)?.token || '');
        if (!(await allowShared(`verify-email:${clientIp(headers)}`, 30, 15 * 60_000))) {
            return new Response(renderVerifyResultPage('rate-limited'), { headers: HTML_HEADERS });
        }
        const result = await confirmVerificationToken(token);
        return new Response(renderVerifyResultPage(result.status, result.status === 'verified' ? result.username : undefined), {
            headers: HTML_HEADERS
        });
    });
