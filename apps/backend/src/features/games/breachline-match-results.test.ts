import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';

/** Results reported by dedicated servers. MatchResult.create is replaced, with the unique index emulated. */
const SERVER_KEY = 'k'.repeat(40);
const ANA = 'a'.repeat(24);
const BOB = 'b'.repeat(24);
const MATCH = '0123456789abcdef'.repeat(2);
const report = { matchId: MATCH, team0Score: 5, team1Score: 3, players: [{ userId: ANA, team: 0 }, { userId: BOB, team: 1 }] };

let gamesRoutes: any;
let statsRoutes: any;
let auth: typeof import('../../utils/auth');
let create: ReturnType<typeof spyOn>;
let stored: any[] = [];
let failFor: string | null = null;

beforeAll(async () => {
    process.env.JWT_SECRET = 'test-secret-'.padEnd(40, 'x'); // must match the other route tests
    auth = await import('../../utils/auth');
    gamesRoutes = (await import('./games.routes')).gamesRoutes;
    statsRoutes = (await import('../stats/stats.routes')).statsRoutes;
    const { MatchResult } = await import('../stats/matchResult.model');
    create = spyOn(MatchResult, 'create').mockImplementation((async (doc: any) => {
        if (doc.userId === failFor) throw new Error('database down');
        if (doc.lobbyId && stored.some((r) => r.userId === doc.userId && r.lobbyId === doc.lobbyId)) {
            throw Object.assign(new Error('duplicate key'), { code: 11000 });
        }
        stored.push(doc);
        return { _id: stored.length };
    }) as any);
});
afterAll(() => create.mockRestore());
beforeEach(() => {
    process.env.BREACHLINE_SERVER_KEY = SERVER_KEY;
    stored = [];
    failFor = null;
});
afterEach(() => { delete process.env.BREACHLINE_SERVER_KEY; });

const send = (routes: any, path: string, body: unknown, headers: Record<string, string>) =>
    routes.handle(new Request(`http://localhost/api${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body)
    })) as Promise<Response>;
const post = (body: unknown, headers: Record<string, string> = { 'x-breachline-server-key': SERVER_KEY }) =>
    send(gamesRoutes, '/games/breachline/match-results', body, headers);

describe('breachline match results reported by a dedicated server', () => {
    test('records one verified result per player, from its own point of view', async () => {
        const res = await post(report);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ success: true, recorded: 2, duplicates: 0 });
        const common = { gameKey: 'breachline-overclock', lobbyId: `server:${MATCH}`, verified: true };
        expect(stored).toHaveLength(2);
        expect(stored[0]).toMatchObject({ ...common, userId: ANA, outcome: 'win', teamScore: 5, opponentScore: 3 });
        expect(stored[1]).toMatchObject({ ...common, userId: BOB, outcome: 'loss', teamScore: 3, opponentScore: 5 });
    });

    test('a repeated report adds nothing', async () => {
        await post(report);
        expect(await (await post(report)).json()).toEqual({ success: true, recorded: 0, duplicates: 2 });
        expect(stored).toHaveLength(2);
    });

    test('a retry after a failure adds only the missing results', async () => {
        failFor = BOB;
        expect((await post(report)).status).toBe(500);
        failFor = null;
        expect(await (await post(report)).json()).toEqual({ success: true, recorded: 1, duplicates: 1 });
        expect(stored.map((r) => r.userId).sort()).toEqual([ANA, BOB]);
    });

    test('needs the server key, never a user token', async () => {
        const token = auth.signAccessToken({ id: ANA, username: 'Ana#0001', isAdmin: true });
        expect((await post(report, {})).status).toBe(401);
        expect((await post(report, { 'x-breachline-server-key': 'k'.repeat(39) })).status).toBe(401);
        expect((await post(report, { authorization: `Bearer ${token}` })).status).toBe(401);
        expect(auth.isGameTokenAllowed('POST', '/api/games/breachline/match-results')).toBe(false);
        delete process.env.BREACHLINE_SERVER_KEY;
        expect((await post(report)).status).toBe(503);
        expect(stored).toHaveLength(0);
    });

    test.each([
        ['a short match id', { ...report, matchId: 'abc' }],
        ['an object as match id', { ...report, matchId: { $ne: null } }],
        ['a missing score', { ...report, team1Score: undefined }],
        ['a negative score', { ...report, team0Score: -1 }],
        ['a fractional score', { ...report, team0Score: 1.5 }],
        ['an unknown team', { ...report, players: [{ userId: ANA, team: 2 }] }],
        ['an invalid user id', { ...report, players: [{ userId: 'ana', team: 0 }] }],
        ['no player', { ...report, players: [] }]
    ])('rejects %s', async (_label, body) => {
        expect((await post(body)).status).toBe(422);
        expect(stored).toHaveLength(0);
    });

    test('rejects the same player twice', async () => {
        const res = await post({ ...report, players: [{ userId: ANA, team: 0 }, { userId: ANA.toUpperCase(), team: 1 }] });
        expect(res.status).toBe(400);
        expect(stored).toHaveLength(0);
    });

    test('a player can neither mark its own report as verified nor block the one of the server', async () => {
        const own = { gameKey: 'breachline-overclock', lobbyId: `server:${MATCH}`, outcome: 'win', teamScore: 9, opponentScore: 0, verified: true };
        const token = auth.signGameToken({ id: BOB, username: 'Bob#0002' });
        await send(statsRoutes, '/stats/match', own, { authorization: `Bearer ${token}` });
        expect(stored.some((r) => r.verified || r.lobbyId)).toBe(false);
        expect(await (await post(report)).json()).toEqual({ success: true, recorded: 2, duplicates: 0 });
    });
});
