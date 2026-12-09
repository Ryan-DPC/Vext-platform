
import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { JWT_SECRET } from '../../config/jwt';
import { stickArenaStatsService } from './stick-arena-stats.service';
import { BoundedString, LIMITS, LimitQuery, ObjectIdString } from '../../utils/validation';

const StatCounter = () => t.Optional(t.Number({ minimum: 0, maximum: LIMITS.statValue }));

// Only the counters the stats service reads; anything else (e.g. a forged `won` flag) is stripped.
const PlayerMatchStats = t.Object({
    kills: StatCounter(),
    deaths: StatCounter(),
    damageDealt: StatCounter(),
    damageTaken: StatCounter(),
    powerupsCollected: StatCounter(),
    weaponUsed: t.Optional(BoundedString(32))
});

const MatchRecordBody = t.Object({
    winnerId: ObjectIdString(),
    loserId: ObjectIdString(),
    winnerScore: StatCounter(),
    loserScore: StatCounter(),
    duration: StatCounter(),
    winnerStats: t.Optional(PlayerMatchStats),
    loserStats: t.Optional(PlayerMatchStats)
});

const LeaderboardSort = t.Union([
    t.Literal('ranking'),
    t.Literal('wins'),
    t.Literal('winRate'),
    t.Literal('winStreak'),
    t.Literal('kills')
]);

export const stickArenaRoutes = new Elysia({ prefix: '/api/stick-arena' })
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
    // Public routes (Leaderboard)
    .get('/leaderboard', async ({ query }) => {
        const { sortBy, limit } = query;
        return await stickArenaStatsService.getLeaderboard(sortBy, limit ?? 100);
    }, {
        query: t.Object({
            sortBy: t.Optional(LeaderboardSort),
            limit: LimitQuery(100)
        })
    })
    .get('/leaderboard/top', async ({ query }) => {
        const { limit } = query;
        return await stickArenaStatsService.getTopPlayers(limit ?? 10);
    }, {
        query: t.Object({ limit: LimitQuery(100) })
    })
    // Match recording (might be called by game server or client - protecting with auth for now but might need API key)
    .post('/match/record', async ({ body, user, set }) => {
        if (!user) {
            // In future, might use API Key for game server
            set.status = 401;
            return { message: 'Unauthorized' };
        }
        // Seul un participant (ou un admin) peut enregistrer un match, pour ne pas fausser les stats des autres
        const m = body;
        const uid = String((user as any).id);
        if (!(user as any).isAdmin && ![m.winnerId, m.loserId].includes(uid)) {
            set.status = 403;
            return { message: 'Seuls les participants peuvent enregistrer ce match.' };
        }
        if (m.winnerId === m.loserId) {
            set.status = 400;
            return { message: 'Match invalide.' };
        }
        try {
            return await stickArenaStatsService.recordMatch(body);
        } catch (err: any) {
            set.status = 500;
            return { message: err.message };
        }
    }, {
        body: MatchRecordBody
    })
    // Protected User Stats
    .group('/stats', (app) => app
        .derive(async ({ headers, jwt, set }) => {
            const auth = headers['authorization'];
            if (!auth || !auth.startsWith('Bearer ')) {
                set.status = 401;
                throw new Error('Unauthorized');
            }
            const token = auth.slice(7);
            const payload = await jwt.verify(token);
            if (!payload) {
                set.status = 401;
                throw new Error('Unauthorized');
            }
            return { user: payload };
        })
        .get('/me', async ({ user }) => {
            return await stickArenaStatsService.getOrCreateStats((user as any).id);
        })
        .get('/rank', async ({ user }) => {
            return await stickArenaStatsService.getUserRank((user as any).id);
        })
        .get('/history', async ({ user, query }) => {
            const { limit } = query;
            return await stickArenaStatsService.getMatchHistory((user as any).id, limit ?? 10);
        }, {
            query: t.Object({ limit: LimitQuery(100) })
        })
        .get('/user/:userId', async ({ params: { userId } }) => {
            return await stickArenaStatsService.getOrCreateStats(userId);
        }, {
            params: t.Object({ userId: ObjectIdString() })
        })
    );

// Note: The original route '/' serving the game HTML is omitted here as backend should be API only.
// Static files usually served by frontend or Nginx. If needed, we can use `elysia-static`.
