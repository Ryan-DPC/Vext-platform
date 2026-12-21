import { Elysia, t } from 'elysia';
import { authPlugin } from '../../utils/auth';
import { redisService } from '../../services/redis.service';
import { getR2QuotaStatus, setR2AllowOverage } from '../../services/r2.service';
import { GameModel } from '../games/game.model';

export const adminRoutes = new Elysia({ prefix: '/api/admin' })
    .use(authPlugin)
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
            const syncStatus: Record<string, { lastSync: Date | null }> = {};
            for (const g of dbGames as any[]) {
                const slug = g.folder_name || g._id.toString();
                // Field names match the admin panel (gameName, price, enabled).
                games[slug] = {
                    gameName: g.game_name,
                    name: g.game_name,
                    version: g.version || '0.0.0',
                    status: g.status,
                    price: Number(g.price) || 0,
                    enabled: g.status === 'disponible'
                };
                syncStatus[slug] = { lastSync: g.updated_at || null };
            }
            return {
                success: true,
                games,
                syncStatus
            };
        } catch (error: any) {
            console.error('Status error:', error);
            set.status = 500;
            return { error: error.message };
        }
    })
    .post('/sync-db', ({ set }) => {
        // Not implemented: answer honestly instead of reporting a success.
        set.status = 501;
        return { success: false, message: 'DB sync not implemented yet' };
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
