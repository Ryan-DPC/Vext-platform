import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test';

/** Player records and leaderboards. MatchResult.aggregate is replaced: only the query and the answer are checked. */
const ANA = 'a'.repeat(24);
let statsRoutes: any;
let auth: typeof import('../../utils/auth');
let aggregate: ReturnType<typeof spyOn>;
let pipelines: any[][] = [];
let rows: any[] = [];

beforeAll(async () => {
    process.env.JWT_SECRET = 'test-secret-'.padEnd(40, 'x'); // must match the other route tests
    auth = await import('../../utils/auth');
    statsRoutes = (await import('./stats.routes')).statsRoutes;
    const { MatchResult } = await import('./matchResult.model');
    aggregate = spyOn(MatchResult, 'aggregate').mockImplementation((async (pipeline: any[]) => {
        pipelines.push(pipeline);
        return rows;
    }) as any);
});
afterAll(() => aggregate.mockRestore());
beforeEach(() => { pipelines = []; rows = []; });

const get = (path: string, signedIn = true) => statsRoutes.handle(new Request(`http://localhost/api/stats/${path}`, {
    headers: signedIn ? { authorization: `Bearer ${auth.signGameToken({ id: ANA, username: 'Ana#0001' })}` } : {}
})) as Promise<Response>;

describe('match record and leaderboard', () => {
    test('both read verified results of one game only', async () => {
        expect((await get('matches/breachline-overclock')).status).toBe(200);
        expect((await get('leaderboard/breachline-overclock')).status).toBe(200);
        expect(pipelines).toHaveLength(2);
        for (const [first] of pipelines) expect(first.$match).toMatchObject({ gameKey: 'breachline-overclock', verified: true });
        expect(String(pipelines[0]![0].$match.userId)).toBe(ANA);
    });

    test('a player without a verified match has an empty record', async () => {
        expect(await (await get('matches/breachline-overclock')).json())
            .toEqual({ gameKey: 'breachline-overclock', played: 0, wins: 0, losses: 0, draws: 0, winRate: 0, lastPlayed: null });
    });

    test('the leaderboard gives positions, win rates and public names only', async () => {
        rows = [
            { _id: ANA, user: { username: 'Ana#0001', email: 'ana@example.test' }, played: 3, wins: 2, losses: 1, draws: 0 },
            { _id: 'b'.repeat(24), user: { username: 'Bob#0002' }, played: 2, wins: 0, losses: 1, draws: 1 }
        ];
        const { players } = await (await get('leaderboard/breachline-overclock?limit=2')).json() as any;
        expect(players[0]).toEqual({ position: 1, userId: ANA, username: 'Ana#0001', played: 3, wins: 2, losses: 1, draws: 0, winRate: 67 });
        expect(players[1]).toMatchObject({ position: 2, winRate: 0 });
        expect(pipelines[0]!.at(-1)).toEqual({ $limit: 2 });
    });

    test('never shows a username that is an e-mail address', async () => {
        rows = [{ _id: ANA, user: { username: 'ana@example.test#0001' }, played: 1, wins: 1, losses: 0, draws: 0 }];
        const answer = await (await get('leaderboard/breachline-overclock')).text();
        expect(answer).not.toContain('@');
        expect(JSON.parse(answer).players[0].username).toBe('Player');
    });

    test('needs a session, and accepts the game token', async () => {
        for (const path of ['matches/breachline-overclock', 'leaderboard/breachline-overclock']) {
            expect((await get(path, false)).status).toBe(401);
            expect(auth.isGameTokenAllowed('GET', `/api/stats/${path}`)).toBe(true);
            expect(auth.isGameTokenAllowed('POST', `/api/stats/${path}`)).toBe(false);
        }
    });

    test('rejects an invalid game key or limit', async () => {
        for (const path of ['matches/Bad_Key', 'leaderboard/Bad_Key', 'leaderboard/breachline-overclock?limit=0', 'leaderboard/breachline-overclock?limit=1000']) {
            expect((await get(path)).status).toBe(422);
        }
        expect(pipelines).toHaveLength(0);
    });
});
