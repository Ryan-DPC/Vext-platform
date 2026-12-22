import { Elysia, t } from 'elysia';
import { authPlugin } from '../../utils/auth';
import { UserModel } from '@vext/database';

const PlatformAccountText = () => t.Optional(t.String({ maxLength: 128 }));

export const platformsRoutes = new Elysia({ prefix: '/api/platforms' })
    .use(authPlugin)
    .post('/epic/link/start', async ({ user, set }) => {
        if (!user) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
        const clientId = process.env.EPIC_CLIENT_ID;
        if (clientId) {
            const redirectUri = encodeURIComponent(process.env.EPIC_REDIRECT_URI || 'https://hoopslive.ch/vext/api/platforms/epic/callback');
            const url = `https://www.epicgames.com/id/authorize?client_id=${clientId}&response_type=code&scope=basic_profile&redirect_uri=${redirectUri}`;
            return { mode: 'oauth', url };
        }
        return { mode: 'local' };
    })
    .post('/epic/link', async ({ user, body, set }) => {
        if (!user) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
        const epicId = body?.epic_id?.trim() || 'local';
        const epicUsername = body?.epic_username?.trim() || 'Epic Games (Local)';
        await UserModel.updateOne(
            { _id: (user as any).id },
            { $set: { epic_id: epicId, epic_username: epicUsername } }
        );
        return { success: true, epic_id: epicId, epic_username: epicUsername };
    }, {
        body: t.Optional(t.Object({
            epic_id: PlatformAccountText(),
            epic_username: PlatformAccountText()
        }))
    })
    .delete('/epic/link', async ({ user, set }) => {
        if (!user) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
        await UserModel.updateOne(
            { _id: (user as any).id },
            { $unset: { epic_id: 1, epic_username: 1 } }
        );
        return { success: true };
    })
    .post('/ea/link', async ({ user, body, set }) => {
        if (!user) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
        const eaId = body?.ea_id?.trim() || 'local';
        const eaUsername = body?.ea_username?.trim() || 'EA App (Local)';
        await UserModel.updateOne(
            { _id: (user as any).id },
            { $set: { ea_id: eaId, ea_username: eaUsername } }
        );
        return { success: true, ea_id: eaId, ea_username: eaUsername };
    }, {
        body: t.Optional(t.Object({
            ea_id: PlatformAccountText(),
            ea_username: PlatformAccountText()
        }))
    })
    .delete('/ea/link', async ({ user, set }) => {
        if (!user) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
        await UserModel.updateOne(
            { _id: (user as any).id },
            { $unset: { ea_id: 1, ea_username: 1 } }
        );
        return { success: true };
    });
