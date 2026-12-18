import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { UserModel } from '@vext/database';
import { JWT_SECRET } from '../../config/jwt';
import { allowShared, clientIp } from '../../utils/rateLimit';
import { QrAuthError, QrAuthService, sanitizeAuthUser } from './qr-auth.service';

export interface QrAuthRoutesDeps {
    service?: QrAuthService;
    findUserById?: (userId: string) => Promise<any | null>;
    verifyPassword?: (plain: string, hash: string) => Promise<boolean>;
}

const defaultFindUserById = async (userId: string) => {
    const doc = await UserModel.findById(userId).lean();
    if (!doc) return null;
    return { ...doc, id: (doc as any)._id.toString() };
};

export function createQrAuthRoutes(deps: QrAuthRoutesDeps = {}) {
    const service = deps.service ?? new QrAuthService();
    const findUserById = deps.findUserById ?? defaultFindUserById;
    const verifyPassword = deps.verifyPassword ?? ((plain: string, hash: string) => Bun.password.verify(plain, hash));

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
            if (!(await allowShared(`qr-session:${ip}`, 20, 5 * 60_000))) {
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
            if (!(await allowShared(`qr-poll:${ip}`, 180, 5 * 60_000))) {
                set.status = 429;
                return { success: false, message: 'Trop de requêtes de vérification.' };
            }

            try {
                const result = await service.pollSession(body.challengeId, body.pollSecret);
                if (result.status !== 'approved' || !result.userId) {
                    return {
                        success: true,
                        status: result.status,
                        expiresAt: result.expiresAt,
                        verificationCode: result.verificationCode,
                        formattedCode: result.formattedCode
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
            if (!(await allowShared(`qr-inspect:${authUser.id}`, 30, 5 * 60_000))) {
                set.status = 429;
                return { success: false, message: 'Trop de scans effectués. Patientez un instant.' };
            }

            try {
                const session = await service.inspectSession(authUser.id, body.challengeId);
                return { success: true, session };
            } catch (err: any) {
                set.status = err instanceof QrAuthError ? err.status : 500;
                return { success: false, message: err?.message || 'Session QR invalide.' };
            }
        }, {
            body: t.Object({
                challengeId: t.String({ minLength: 1, maxLength: 128 })
            })
        })
        .post('/approve', async ({ body, authUser, set }) => {
            if (!authUser) {
                set.status = 401;
                return { success: false, message: 'Authentification requise.' };
            }
            // Per-session attempts are capped in the service; this caps guessing across sessions.
            if (!(await allowShared(`qr-approve:${authUser.id}`, 20, 5 * 60_000))) {
                set.status = 429;
                return { success: false, message: 'Trop de tentatives. Patientez quelques minutes.' };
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

                if (body.method === 'code') {
                    if (!body.code) {
                        set.status = 400;
                        return { success: false, message: 'Saisissez le code affiché sur l\'ordinateur.' };
                    }
                    return await service.approveSession(authUser.id, body.challengeId, { method: 'code', code: body.code });
                }

                if (!body.keyId || !body.keySecret) {
                    set.status = 400;
                    return { success: false, message: 'Passkey manquant.' };
                }
                return await service.approveSession(authUser.id, body.challengeId, {
                    method: 'passkey',
                    keyId: body.keyId,
                    keySecret: body.keySecret
                });
            } catch (err: any) {
                set.status = err instanceof QrAuthError ? err.status : 500;
                return { success: false, message: err?.message || 'Impossible d\'approuver la session.' };
            }
        }, {
            body: t.Object({
                challengeId: t.String({ minLength: 1, maxLength: 128 }),
                method: t.Union([t.Literal('code'), t.Literal('passkey')]),
                code: t.Optional(t.String({ maxLength: 16 })),
                keyId: t.Optional(t.String({ maxLength: 64 })),
                keySecret: t.Optional(t.String({ maxLength: 128 }))
            })
        })
        .post('/device-keys', async ({ body, authUser, set }) => {
            if (!authUser) {
                set.status = 401;
                return { success: false, message: 'Authentification requise.' };
            }
            if (!(await allowShared(`qr-device-key:${authUser.id}`, 5, 15 * 60_000))) {
                set.status = 429;
                return { success: false, message: 'Trop de tentatives. Réessayez plus tard.' };
            }

            try {
                const user = await findUserById(authUser.id);
                if (!user) {
                    set.status = 404;
                    return { success: false, message: 'Utilisateur introuvable.' };
                }
                if (!user.password) {
                    set.status = 400;
                    return { success: false, message: 'Ce compte n\'a pas de mot de passe défini.' };
                }
                // The password is what stops someone holding an unlocked phone from enrolling their own passkey.
                if (!(await verifyPassword(body.password, user.password))) {
                    set.status = 401;
                    return { success: false, message: 'Mot de passe incorrect.' };
                }

                const key = await service.enrollDeviceKey(authUser.id, body.label);
                return { success: true, ...key };
            } catch (err: any) {
                set.status = err instanceof QrAuthError ? err.status : 500;
                return { success: false, message: err?.message || 'Impossible d\'activer le passkey.' };
            }
        }, {
            body: t.Object({
                password: t.String({ minLength: 1, maxLength: 256 }),
                label: t.Optional(t.String({ maxLength: 80 }))
            })
        })
        .delete('/device-keys/:keyId', async ({ params, authUser, set }) => {
            if (!authUser) {
                set.status = 401;
                return { success: false, message: 'Authentification requise.' };
            }

            try {
                return await service.revokeDeviceKey(authUser.id, params.keyId);
            } catch (err: any) {
                set.status = err instanceof QrAuthError ? err.status : 500;
                return { success: false, message: err?.message || 'Impossible de supprimer le passkey.' };
            }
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
