
import { Elysia, t } from 'elysia';
import { authPlugin } from '../../utils/auth';
import { StatsService } from './stats.service';
import { allowShared } from '../../utils/rateLimit';
import { GameIdentifier, LimitQuery, ObjectIdString } from '../../utils/validation';

const MATCH_REPORTS_PER_USER_PER_HOUR = 60;
const MAX_SCORE = 1000;
const GameKey = () => t.String({ pattern: '^[a-z0-9][a-z0-9-]{0,63}$' });

export const statsRoutes = new Elysia({ prefix: '/api/stats' })
    .use(authPlugin)
    .onBeforeHandle(({ user, set }) => {
        if (!user) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
    })

    // Session Management
    .post('/session/start', async ({ body, user, set }) => {
        try {
            const { gameId } = body;
            const result = await StatsService.startSession(user!.id as string, gameId);
            return result;
        } catch (error: any) {
            set.status = 500;
            return { message: error.message };
        }
    }, {
        body: t.Object({
            gameId: GameIdentifier()
        })
    })

    .post('/session/end', async ({ body, user, set }) => {
        try {
            const { sessionId } = body;
            const result = await StatsService.endSession(user!.id as string, sessionId);
            return result;
        } catch (error: any) {
            set.status = 500;
            return { message: error.message };
        }
    }, {
        body: t.Object({
            sessionId: ObjectIdString()
        })
    })

    // Match result reported by a game client, from the calling player's point of view.
    .post('/match', async ({ body, user, set }) => {
        if (!(await allowShared(`stats-match:${user!.id}`, MATCH_REPORTS_PER_USER_PER_HOUR, 60 * 60_000))) {
            set.status = 429;
            return { message: 'Too many match reports' };
        }
        try {
            return await StatsService.recordMatchResult(user!.id, body);
        } catch {
            set.status = 500;
            return { message: 'Could not record the match result' };
        }
    }, {
        body: t.Object({
            gameKey: GameKey(),
            lobbyId: t.Optional(t.String({ maxLength: 128 })),
            outcome: t.Union([t.Literal('win'), t.Literal('loss'), t.Literal('draw')]),
            teamScore: t.Integer({ minimum: 0, maximum: MAX_SCORE }),
            opponentScore: t.Integer({ minimum: 0, maximum: MAX_SCORE })
        })
    })

    // Verified results only: see StatsService.
    .get('/matches/:gameKey', async ({ user, params: { gameKey }, set }) => {
        try {
            return await StatsService.getMatchRecord(user!.id as string, gameKey);
        } catch {
            set.status = 500;
            return { message: 'Could not read the match record' };
        }
    }, {
        params: t.Object({ gameKey: GameKey() })
    })
    .get('/leaderboard/:gameKey', async ({ params: { gameKey }, query, set }) => {
        try {
            return { gameKey, players: await StatsService.getMatchLeaderboard(gameKey, query.limit ?? 50) };
        } catch {
            set.status = 500;
            return { message: 'Could not read the leaderboard' };
        }
    }, {
        params: t.Object({ gameKey: GameKey() }),
        query: t.Object({ limit: LimitQuery(100) })
    })

    // Data Retrieval
    .get('/global', async ({ user, set }) => {
        try {
            const result = await StatsService.getGlobalStats(user!.id as string);
            return result;
        } catch (error: any) {
            set.status = 500;
            return { message: error.message };
        }
    })

    .get('/:gameId', async ({ user, params: { gameId }, set }) => {
        try {
            const result = await StatsService.getGameStats(user!.id as string, gameId);
            return result;
        } catch (error: any) {
            set.status = 500;
            return { message: error.message };
        }
    }, {
        params: t.Object({ gameId: GameIdentifier() })
    });
