import { allowShared, clientIp } from '../../utils/rateLimit';
import { authPlugin, bearerToken, signGameToken, verifyAuthToken } from '../../utils/auth';
import { sessionService } from './session.service';
import { t, Elysia } from 'elysia';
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
import { LIMITS } from '../../utils/validation';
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
    .use(authPlugin)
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
            email: t.String({ format: 'email', maxLength: LIMITS.email }),
            password: t.String({ minLength: PASSWORD_MIN_LENGTH, maxLength: PASSWORD_MAX_LENGTH }),
            tag: t.String({ minLength: 3, maxLength: 4 })
        })
    })
    .post('/login', async ({ body, set, headers }) => {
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

        const session = await sessionService.issue({ id: String(user.id), username: user.username, isAdmin: user.isAdmin === true });

        // Security alert on the user's phones (the device signing in has no push token yet).
        void sendPushToUsers([String(user.id)], { kind: 'new-login' });

        return {
            success: true,
            ...session,
            user: sanitizeAuthUser(user)
        };
    }, {
        body: t.Object({
            // A username or an e-mail. Wide bounds: older accounts may exceed the current password limit.
            username: t.String({ maxLength: LIMITS.email }),
            password: t.String({ maxLength: 1024 })
        })
    })
    .post('/verify-code', async ({ body, set, headers }) => {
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

        const session = await sessionService.issue({ id: (user as any)._id.toString(), username: user.username, isAdmin: user.isAdmin === true });

        return {
            success: true,
            message: 'Votre adresse e-mail a été vérifiée avec succès !',
            ...session,
            user: sanitizeAuthUser({ ...user, id: (user as any)._id.toString() })
        };
    }, {
        body: t.Object({
            email: t.String({ maxLength: LIMITS.email }),
            code: t.String({ maxLength: 16 }),
            purpose: t.Optional(t.Union([
                t.Literal('email_verify'),
                t.Literal('password_reset'),
                t.Literal('email_change')
            ]))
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

        if (purpose && purpose !== 'email_verify') {
            set.status = 400;
            return { success: false, message: 'Type de demande non pris en charge.' };
        }

        // Same answer whether or not the address has an account, so this route cannot list accounts.
        const genericAnswer = {
            success: true,
            message: 'Si un compte non confirmé utilise cette adresse, un nouveau lien vient d\'être envoyé.'
        };

        const user = await Users.getUserByEmail(String(email).toLowerCase().trim());
        if (!user || user.is_verified !== false) {
            return genericAnswer;
        }

        // No poll secret here: this route is not authenticated, so it only re-sends the e-mail.
        await sendLinkFor({ id: user.id, email: user.email, username: user.username });
        return genericAnswer;
    }, {
        body: t.Object({
            email: t.String({ maxLength: LIMITS.email }),
            purpose: t.Optional(t.String({ maxLength: 32 }))
        })
    })
    .post('/verification-status', async ({ body, set, headers }) => {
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

        const session = await sessionService.issue({ id: user.id, username: user.username, isAdmin: user.isAdmin === true });
        return { success: true, status: 'verified', ...session, user };
    }, {
        body: t.Object({
            verificationId: t.String({ minLength: 1, maxLength: 64 }),
            pollSecret: t.String({ minLength: 1, maxLength: 128 })
        })
    })
    .post('/change-password', async ({ body, set, headers }) => {
        const token = bearerToken(headers);
        const payload = token ? verifyAuthToken(token) : null;
        if (!payload || payload.scope !== 'access') {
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
        // A new password ends every other session; this device gets a fresh one.
        await sessionService.revokeAll(userId);
        const session = await sessionService.issue({ id: userId, username: payload.username, isAdmin: payload.isAdmin });
        return { success: true, message: 'Mot de passe modifié.', ...session };
    }, {
        body: t.Object({
            currentPassword: t.String({ minLength: 1, maxLength: PASSWORD_MAX_LENGTH }),
            newPassword: t.String({ minLength: 1, maxLength: PASSWORD_MAX_LENGTH })
        })
    })
    // Renews the access token. The refresh token is single-use: a new one comes back each time.
    .post('/refresh', async ({ body, set, headers }) => {
        if (!(await allowShared(`refresh:${clientIp(headers)}`, 120, 15 * 60_000))) {
            set.status = 429;
            return { success: false, message: 'Trop de requêtes. Réessayez dans un instant.' };
        }
        const outcome = await sessionService.refresh(body.refreshToken);
        if (!outcome.ok) {
            set.status = 401;
            return { success: false, code: outcome.reason, message: 'Session expirée. Reconnectez-vous.' };
        }
        return { success: true, ...outcome.tokens };
    }, {
        body: t.Object({ refreshToken: t.String({ minLength: 16, maxLength: 256 }) })
    })
    // Ends this device's session.
    .post('/logout', async ({ body }) => {
        await sessionService.revoke(body.refreshToken);
        return { success: true };
    }, {
        body: t.Object({ refreshToken: t.String({ minLength: 16, maxLength: 256 }) })
    })
    // Short-lived token for a game executable: it only reaches game routes (see GAME_TOKEN_ROUTES).
    .post('/game-token', ({ user, set }) => {
        if (!user || user.scope !== 'access') {
            set.status = 401;
            return { success: false, message: 'Unauthorized' };
        }
        return { success: true, token: signGameToken(user) };
    })
    // Page opened from the e-mail. GET only shows a button, so mail scanners that prefetch
    // links don't confirm the address on the user's behalf.
    .get('/verify-email', ({ query }) => {
        const token = String(query.token || '');
        return new Response(token ? renderVerifyConfirmPage(token) : renderVerifyResultPage('invalid'), {
            headers: HTML_HEADERS
        });
    }, {
        query: t.Object({ token: t.Optional(t.String({ maxLength: 256 })) })
    })
    .post('/verify-email', async ({ body, headers }) => {
        const token = body?.token || '';
        if (!(await allowShared(`verify-email:${clientIp(headers)}`, 30, 15 * 60_000))) {
            return new Response(renderVerifyResultPage('rate-limited'), { headers: HTML_HEADERS });
        }
        const result = await confirmVerificationToken(token);
        return new Response(renderVerifyResultPage(result.status, result.status === 'verified' ? result.username : undefined), {
            headers: HTML_HEADERS
        });
    }, {
        body: t.Optional(t.Object({ token: t.Optional(t.String({ maxLength: 256 })) }))
    });
