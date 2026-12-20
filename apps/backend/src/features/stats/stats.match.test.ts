import { beforeAll, describe, expect, test } from 'bun:test';
import { createHmac } from 'crypto';

/**
 * POST /api/stats/match: authentication, game-token scope and input validation.
 * Every request here is rejected before any database access, so no database is needed.
 */
const SECRET = 'test-secret-'.padEnd(40, 'x'); // must match the other route tests: config/jwt is shared in the process
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(typ: 'access' | 'game') {
    const h = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ id: '000000000000000000000001', username: 'u#0001', typ, exp: Math.floor(Date.now() / 1000) + 3600 })}`;
    return `${h}.${createHmac('sha256', SECRET).update(h).digest('base64url')}`;
}

let statsRoutes: any;
let isGameTokenAllowed: (method: string, path: string) => boolean;

beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    statsRoutes = (await import('./stats.routes')).statsRoutes;
    isGameTokenAllowed = (await import('../../utils/auth')).isGameTokenAllowed;
});

const valid = { gameKey: 'breachline-overclock', lobbyId: 'ABC123', outcome: 'win', teamScore: 3, opponentScore: 1 };

const post = (body: unknown, tok?: string) =>
    statsRoutes.handle(new Request('http://localhost/api/stats/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
        body: JSON.stringify(body)
    }));

describe('POST /api/stats/match', () => {
    test('is reachable with a game token', () => {
        expect(isGameTokenAllowed('POST', '/api/stats/match')).toBe(true);
        expect(isGameTokenAllowed('DELETE', '/api/stats/match')).toBe(false);
    });

    test('refuses anonymous requests', async () => {
        expect((await post(valid)).status).toBe(401);
    });

    test.each([
        ['an unknown outcome', { ...valid, outcome: 'victory' }],
        ['a negative score', { ...valid, teamScore: -1 }],
        ['an absurd score', { ...valid, opponentScore: 100000 }],
        ['a fractional score', { ...valid, teamScore: 1.5 }],
        ['a game key with a path', { ...valid, gameKey: '../admin' }],
        ['an uppercase game key', { ...valid, gameKey: 'Breachline' }],
        ['an oversized lobby id', { ...valid, lobbyId: 'x'.repeat(129) }],
        ['a missing outcome', { gameKey: 'breachline-overclock', teamScore: 1, opponentScore: 0 }]
    ])('rejects %s', async (_label, body) => {
        expect((await post(body, token('game'))).status).toBe(422);
    });
});
