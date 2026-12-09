import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { UserModel } from '@vext/database';
import { JWT_SECRET } from '../../config/jwt';
import { allow, clientIp } from '../../utils/rateLimit';
import { QrAuthError, QrAuthService, sanitizeAuthUser } from './qr-auth.service';

export interface QrAuthRoutesDeps {
    service?: QrAuthService;
    findUserById?: (userId: string) => Promise<any | null>;
}

const defaultFindUserById = async (userId: string) => {
    const doc = await UserModel.findById(userId).lean();
    if (!doc) return null;
    return { ...doc, id: (doc as any)._id.toString() };
};

export function createQrAuthRoutes(deps: QrAuthRoutesDeps = {}) {
    const service = deps.service ?? new QrAuthService();
    const findUserById = deps.findUserById ?? defaultFindUserById;

    return new Elysia({ prefix: '/api/auth/qr' })
        .use(jwt({
            name: 'jwt',
            secret: JWT_SECRET
        }))
        .derive(async ({ headers, jwt }) => {
            const auth = headers['authorization'];
            if (!auth || !auth.startsWith('Bearer ')) {
                return { authUser: null as { id: string; username?: string; isAdmin?: boolean } | null };
            }
            try {
                const token = auth.slice(7);
                const payload: any = await jwt.verify(token);
                if (!payload || !payload.id) {
                    return { authUser: null };
                }
                return {
                    authUser: {
                        id: String(payload.id),
                        username: payload.username ? String(payload.username) : undefined,
                        isAdmin: Boolean(payload.isAdmin)
                    }
                };
            } catch {
                return { authUser: null };
            }
        })
        .post('/session', async ({ body, headers, set }) => {
            const ip = clientIp(headers);
            if (!allow(`qr-session:${ip}`, 20, 5 * 60_000)) {
                set.status = 429;
                return { success: false, message: 'Trop de demandes de session QR. Réessayez dans quelques minutes.' };
            }

            try {
                const payload = (body || {}) as { deviceName?: string; platform?: string };
                const session = await service.createSession({
                    deviceName: payload.deviceName,
                    platform: payload.platform,
                    ipAddress: ip,
                    userAgent: headers['user-agent'] || ''
                });
                return { success: true, ...session };
            } catch (err: any) {
                set.status = err instanceof QrAuthError ? err.status : 500;
                return { success: false, message: err?.message || 'Impossible de créer une session QR.' };
            }
        }, {
            body: t.Optional(t.Object({
                deviceName: t.Optional(t.String()),
                platform: t.Optional(t.String())
            }))
        })
        .post('/poll', async ({ body, headers, jwt, set }) => {
            const ip = clientIp(headers);
            if (!allow(`qr-poll:${ip}`, 180, 5 * 60_000)) {
                set.status = 429;
                return { success: false, message: 'Trop de requêtes de vérification.' };
            }

            try {
                const result = await service.pollSession(body.challengeId, body.pollSecret);
                if (result.status !== 'approved' || !result.userId) {
                    return {
                        success: true,
                        status: result.status,
                        expiresAt: result.expiresAt
                    };
                }

                const user = await findUserById(result.userId);
                if (!user) {
                    set.status = 404;
                    return { success: false, message: 'Utilisateur introuvable.' };
                }
                if (user.is_verified === false) {
                    set.status = 403;
                    return { success: false, message: 'Compte non vérifié.' };
                }

                const safeUser = sanitizeAuthUser(user)!;
                const token = await jwt.sign({
                    id: safeUser.id,
                    username: safeUser.username,
                    isAdmin: Boolean(safeUser.isAdmin)
                });

                return {
                    success: true,
                    status: 'approved',
                    token,
                    user: safeUser
                };
            } catch (err: any) {
                set.status = err instanceof QrAuthError ? err.status : 500;
                return { success: false, message: err?.message || 'Erreur lors de la vérification QR.' };
            }
        }, {
            body: t.Object({
                challengeId: t.String({ minLength: 1 }),
                pollSecret: t.String({ minLength: 1 })
            })
        })
        .post('/inspect', async ({ body, authUser, set }) => {
            if (!authUser) {
                set.status = 401;
                return { success: false, message: 'Authentification requise.' };
            }
            if (!allow(`qr-inspect:${authUser.id}`, 30, 5 * 60_000)) {
                set.status = 429;
                return { success: false, message: 'Trop de scans effectués. Patientez un instant.' };
            }

            // Typed codes are guessable, so they get a tighter budget than QR scans.
            if (!body.challengeId && body.pairingCode && !allow(`qr-code-entry:${authUser.id}`, 10, 5 * 60_000)) {
                set.status = 429;
                return { success: false, message: 'Trop de codes saisis. Patientez quelques minutes.' };
            }

            try {
                const session = await service.inspectSession(authUser.id, {
                    challengeId: body.challengeId,
                    pairingCode: body.pairingCode
                });
                return { success: true, session };
            } catch (err: any) {
                set.status = err instanceof QrAuthError ? err.status : 500;
                return { success: false, message: err?.message || 'Session QR invalide.' };
            }
        }, {
            body: t.Object({
                challengeId: t.Optional(t.String()),
                pairingCode: t.Optional(t.String())
            })
        })
        .post('/approve', async ({ body, authUser, set }) => {
            if (!authUser) {
                set.status = 401;
                return { success: false, message: 'Authentification requise.' };
            }

            try {
                const user = await findUserById(authUser.id);
                if (!user) {
                    set.status = 404;
                    return { success: false, message: 'Utilisateur introuvable.' };
                }
                if (user.is_verified === false) {
                    set.status = 403;
                    return { success: false, message: 'Veuillez d\'abord vérifier votre adresse e-mail.' };
                }
                return await service.approveSession(authUser.id, body.challengeId);
            } catch (err: any) {
                set.status = err instanceof QrAuthError ? err.status : 500;
                return { success: false, message: err?.message || 'Impossible d\'approuver la session.' };
            }
        }, {
            body: t.Object({
                challengeId: t.String({ minLength: 1 })
            })
        })
        .post('/reject', async ({ body, authUser, set }) => {
            if (!authUser) {
                set.status = 401;
                return { success: false, message: 'Authentification requise.' };
            }

            try {
                return await service.rejectSession(authUser.id, body.challengeId);
            } catch (err: any) {
                set.status = err instanceof QrAuthError ? err.status : 500;
                return { success: false, message: err?.message || 'Impossible de refuser la session.' };
            }
        }, {
            body: t.Object({
                challengeId: t.String({ minLength: 1 })
            })
        });
}

export const qrAuthRoutes = createQrAuthRoutes();
