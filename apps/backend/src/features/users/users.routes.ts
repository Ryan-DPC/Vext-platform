
import { Elysia, t } from 'elysia';
import { authPlugin } from '../../utils/auth';
import { UsersService } from './users.service';
import { BadgesService } from './badges.service';
import { registerPushToken, removePushToken } from '@vext/database';
import { detectImageExt } from '../../utils/media';
import { GameIdentifier, LIMITS, NullableText, ObjectIdString } from '../../utils/validation';
import fs from 'fs';
import path from 'path';

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

const userParams = t.Object({ userId: ObjectIdString() });
/**
 * Elysia turns a non-object value into `{}` when every property is optional. These objects replace
 * the stored ones, so an empty one would silently erase the user's links or preferences.
 */
const NON_EMPTY = { minProperties: 1 };
const PreferenceFlag = () => t.Optional(t.Union([t.Boolean(), t.Null()]));

export const usersRoutes = new Elysia({ prefix: '/api/users' })
    .use(authPlugin)
    .onBeforeHandle(({ user, set }) => {
        if (!user) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
    })

    // Profile Management
    .get('/me', async ({ user, set }) => {
        try {
            return await UsersService.getUserProfile(user!.id as string);
        } catch (error: any) {
            set.status = 500;
            return { message: error.message };
        }
    })
    .put('/me', async ({ user, body, set }) => {
        try {
            return await UsersService.updateProfile(user!.id as string, body);
        } catch (error: any) {
            set.status = 400; // Likely validation or duplicate error
            return { message: error.message };
        }
    }, {
        body: t.Object({
            // The service checks the username and e-mail formats and explains what is wrong.
            username: t.Optional(t.String({ maxLength: 64 })),
            email: t.Optional(t.String({ maxLength: LIMITS.email })),
            language: t.Optional(t.String({ maxLength: 32 })),
            bio: t.Optional(t.String({ maxLength: LIMITS.description })),
            social_links: t.Optional(t.Object({
                twitter: NullableText(LIMITS.shortText),
                discord: NullableText(LIMITS.shortText),
                website: NullableText(LIMITS.url)
            }, NON_EMPTY)),
            notification_preferences: t.Optional(t.Object({
                email_updates: PreferenceFlag(),
                push_notifications: PreferenceFlag(),
                marketing_emails: PreferenceFlag()
            }, NON_EMPTY)),
            currentPassword: t.Optional(t.String({ maxLength: 128 }))
        })
    })

    // Mobile push notifications (Expo push tokens)
    .post('/me/push-token', async ({ user, body, set }) => {
        try {
            await registerPushToken(user!.id as string, body.token, { platform: body.platform, locale: body.locale });
            return { success: true };
        } catch (error: any) {
            set.status = 400;
            return { message: error.message };
        }
    }, {
        body: t.Object({
            token: t.String({ minLength: 1, maxLength: 200 }),
            platform: t.Optional(t.String({ maxLength: 20 })),
            locale: t.Optional(t.String({ maxLength: 5 }))
        })
    })
    .delete('/me/push-token', async ({ user, body }) => {
        await removePushToken(user!.id as string, body.token);
        return { success: true };
    }, {
        body: t.Object({ token: t.String({ minLength: 1, maxLength: 200 }) })
    })

    // Avatar upload (multipart/form-data, field "avatar"); the image is stored on Vext storage.
    .post('/avatar', async ({ user, request, set }) => {
        try {
            const type = request.headers.get('content-type') || '';
            // Only uploaded files are accepted: an external URL would let a third party log every viewer's IP.
            if (!type.includes('multipart/form-data')) {
                set.status = 415;
                return { success: false, message: 'Envoyez une image (multipart/form-data, champ « avatar »).' };
            }
            const file = (await request.formData()).get('avatar');
            if (!(file instanceof File)) {
                set.status = 400;
                return { success: false, message: 'Fichier avatar manquant.' };
            }
            if (file.size > MAX_AVATAR_BYTES) {
                set.status = 413;
                return { success: false, message: 'Image trop lourde (2 Mo maximum).' };
            }
            const bytes = new Uint8Array(await file.arrayBuffer());
            const ext = detectImageExt(bytes);
            if (!ext) {
                set.status = 400;
                return { success: false, message: 'Format non supporté (PNG, JPEG, GIF ou WebP).' };
            }
            const dir = path.resolve(process.env.STORAGE_PATH || './storage', 'avatars');
            fs.mkdirSync(dir, { recursive: true });
            // Server-generated name, never the client's
            const name = `${user!.id}_${Date.now()}.${ext}`;
            await Bun.write(path.join(dir, name), bytes);
            const base = (process.env.STORAGE_PUBLIC_URL || `${process.env.BACKEND_URL || ''}/storage`).replace(/\/$/, '');
            const avatarUrl = `${base}/avatars/${name}`;

            const result = await UsersService.updateAvatar(user!.id as string, avatarUrl);
            return { success: true, ...result };
        } catch (error: any) {
            set.status = 500;
            return { success: false, message: error.message };
        }
    })

    // Search
    .get('/search', async ({ query, user, set }) => {
        try {
            const { q } = query;
            if (!q) {
                set.status = 400;
                return { message: 'Query parameter "q" is required' };
            }
            return await UsersService.searchUsers(q, user!.id as string);
        } catch (error: any) {
            set.status = 500;
            return { message: error.message };
        }
    }, {
        query: t.Object({
            q: t.String({ maxLength: LIMITS.searchText })
        })
    })

    // Recent Games
    .get('/recent-games', async ({ user, set }) => {
        try {
            return await UsersService.getRecentGames(user!.id as string);
        } catch (error: any) {
            set.status = 500;
            return { message: error.message };
        }
    })

    // Wishlist
    .get('/wishlist', async ({ user, set }) => {
        try {
            return await UsersService.getWishlist(user!.id as string);
        } catch (error: any) {
            set.status = 500;
            return { message: error.message };
        }
    })
    .post('/wishlist', async ({ user, body, set }) => {
        try {
            const { gameId } = body;
            return await UsersService.addToWishlist(user!.id as string, gameId);
        } catch (error: any) {
            set.status = 500;
            return { message: error.message };
        }
    }, {
        body: t.Object({
            gameId: GameIdentifier()
        })
    })
    .delete('/wishlist/:gameId', async ({ user, params: { gameId }, set }) => {
        try {
            return await UsersService.removeFromWishlist(user!.id as string, gameId);
        } catch (error: any) {
            set.status = 500;
            return { message: error.message };
        }
    }, { params: t.Object({ gameId: GameIdentifier() }) })

    // ELO
    .get('/:userId/elo', async ({ params: { userId }, set }) => {
        try {
            return await UsersService.getUserElo(userId);
        } catch (error: any) {
            set.status = 404;
            return { message: error.message };
        }
    }, { params: userParams })
    .put('/elo', async ({ user, body, set }) => {
        // Fixer librement son propre ELO = tricher au classement : réservé aux admins
        if (!(user as any)?.isAdmin) {
            set.status = 403;
            return { message: 'Admin access required' };
        }
        try {
            const { newElo } = body;
            return await UsersService.updateUserElo(user!.id as string, newElo);
        } catch (error: any) {
            set.status = 500;
            return { message: error.message };
        }
    }, {
        body: t.Object({
            newElo: t.Integer({ minimum: 0, maximum: 10_000 })
        })
    })

    // Badges
    .get('/me/badges', async ({ user, set }) => {
        if (!user) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
        try {
            return { badges: await BadgesService.getUserBadges(user.id as string) };
        } catch (error: any) {
            set.status = 500;
            return { message: error.message };
        }
    })
    .post('/me/badges/evaluate', async ({ user, set }) => {
        if (!user) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
        try {
            return await BadgesService.evaluateAndAwardForUser(user.id as string);
        } catch (error: any) {
            set.status = 500;
            return { message: error.message };
        }
    })
    .get('/:userId/badges', async ({ params: { userId }, set }) => {
        try {
            return { badges: await BadgesService.getUserBadges(userId) };
        } catch (error: any) {
            set.status = 500;
            return { message: error.message };
        }
    }, { params: userParams })

    // Public Profile
    .get('/:userId', async ({ params: { userId }, set }) => {
        try {
            const profile = await UsersService.getPublicProfile(userId);
            if (!profile) {
                set.status = 404;
                return { message: 'User not found' };
            }
            return profile;
        } catch (error: any) {
            set.status = 500;
            return { message: error.message };
        }
    }, { params: userParams });

