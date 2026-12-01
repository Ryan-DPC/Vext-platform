import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { JWT_SECRET } from '../../config/jwt';
import { redisService } from '../../services/redis.service';
import { getR2QuotaStatus, setR2AllowOverage } from '../../services/r2.service';
import { GameModel } from '../games/game.model';

export const adminRoutes = new Elysia({ prefix: '/api/admin' })
    .use(jwt({
        name: 'jwt',
        secret: JWT_SECRET
    }))
    .derive(async ({ headers, jwt }) => {
        const auth = headers['authorization'];
        if (!auth || !auth.startsWith('Bearer ')) {
            return { user: null };
        }
        const token = auth.slice(7);
        const payload = await jwt.verify(token);
        return { user: payload };
    })
    .onBeforeHandle(({ user, set }) => {
        if (!user || !(user as any).isAdmin) {
            set.status = 403;
            return { error: 'Admin access required' };
        }
    })
    .post('/sync-games', async ({ set }) => {
        try {
            await redisService.del('games:all');
            const count = await GameModel.countDocuments();
            return {
                success: true,
                message: `Cache catalogue rafraîchi (${count} jeux en base).`,
                synced: count
            };
        } catch (error: any) {
            console.error('Admin sync error:', error);
            set.status = 500;
            return { error: error.message };
        }
    })
    .get('/sync-status', async ({ set }) => {
        try {
            const dbGames = await GameModel.find().lean();
            const games: Record<string, any> = {};
            for (const g of dbGames as any[]) {
                const slug = g.folder_name || g._id.toString();
                games[slug] = {
                    name: g.game_name,
                    version: g.version || '0.0.0',
                    status: g.status
                };
            }
            return {
                success: true,
                games,
                syncStatus: {}
            };
        } catch (error: any) {
            console.error('Status error:', error);
            set.status = 500;
            return { error: error.message };
        }
    })
    .post('/sync-db', async () => {
        return { success: true, message: 'DB sync not implemented yet' };
    })
    .get('/r2-quota', () => {
        return {
            success: true,
            quota: getR2QuotaStatus()
        };
    })
    .post('/r2-quota/overage', ({ body }) => {
        const quota = setR2AllowOverage(body.allowOverage);
        return {
            success: true,
            quota
        };
    }, {
        body: t.Object({
            allowOverage: t.Boolean()
        })
    });
