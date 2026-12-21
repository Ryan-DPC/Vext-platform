import { beforeAll, describe, expect, test } from 'bun:test';
import { createHmac } from 'crypto';

/**
 * Input validation of the chat, lobby, game-categories, game-ownership and stick-arena routes.
 * Every rejected request fails schema validation before any database access, so no database is needed.
 */
const SECRET = 'test-secret-'.padEnd(40, 'x'); // must match the other route tests: config/jwt is shared in the process
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(payload: Record<string, unknown>) {
    const h = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ typ: 'access', exp: Math.floor(Date.now() / 1000) + 3600, ...(payload as object) })}`;
    return `${h}.${createHmac('sha256', SECRET).update(h).digest('base64url')}`;
}

const USER_ID = '000000000000000000000001';
const OTHER_ID = '000000000000000000000002';
const THIRD_ID = '000000000000000000000003';
const user = token({ id: USER_ID, username: 'u#0001', isAdmin: false });

let chatRoutes: any, lobbyRoutes: any, gameCategoriesRoutes: any, gameOwnershipRoutes: any, stickArenaRoutes: any;

beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    chatRoutes = (await import('./chat/chat.routes')).chatRoutes;
    lobbyRoutes = (await import('./lobby/lobby.routes')).lobbyRoutes;
    gameCategoriesRoutes = (await import('./game-categories/game-categories.routes')).gameCategoriesRoutes;
    gameOwnershipRoutes = (await import('./game-ownership/game-ownership.routes')).gameOwnershipRoutes;
    stickArenaRoutes = (await import('./stick-arena/stick-arena.routes')).stickArenaRoutes;
});

const call = (app: any, method: string, path: string, body?: unknown, tok: string | undefined = user) =>
    app.handle(new Request(`http://localhost${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body)
    }));

const statusOf = async (app: any, method: string, path: string, body?: unknown) =>
    (await call(app, method, path, body)).status;

describe('chat routes', () => {
    test('send: rejects a non-ObjectId recipient, an operator object, and empty or oversized content', async () => {
        expect(await statusOf(chatRoutes, 'POST', '/api/chat/send', { toUserId: 'abc', content: 'hi' })).toBe(422);
        expect(await statusOf(chatRoutes, 'POST', '/api/chat/send', { toUserId: { $ne: null }, content: 'hi' })).toBe(422);
        expect(await statusOf(chatRoutes, 'POST', '/api/chat/send', { toUserId: OTHER_ID, content: '' })).toBe(422);
        expect(await statusOf(chatRoutes, 'POST', '/api/chat/send', { toUserId: OTHER_ID, content: 'x'.repeat(1001) })).toBe(422);
        expect(await statusOf(chatRoutes, 'POST', '/api/chat/send', { toUserId: OTHER_ID, content: { $gt: '' } })).toBe(422);
        expect(await statusOf(chatRoutes, 'POST', '/api/chat/send', { toUserId: OTHER_ID })).toBe(422);
    });

    test('conversation and mark-read: reject ids that are not ObjectIds', async () => {
        expect(await statusOf(chatRoutes, 'GET', '/api/chat/conversation/not-an-id')).toBe(422);
        expect(await statusOf(chatRoutes, 'POST', '/api/chat/mark-read/not-an-id')).toBe(422);
    });
});

describe('lobby routes', () => {
    test('accepts the payloads sent by the desktop client', async () => {
        const created = await call(lobbyRoutes, 'POST', '/api/lobby/create', { gameId: 'chess', gameName: 'Chess' });
        expect(created.status).toBe(200);
        const { lobbyId } = await created.json();
        expect(typeof lobbyId).toBe('string');

        expect(await statusOf(lobbyRoutes, 'POST', '/api/lobby/join', { lobbyId, socketId: 'sock-2' })).toBe(200);
        expect(await (await call(lobbyRoutes, 'GET', `/api/lobby/${lobbyId}/players`)).json()).toContain('sock-2');
        expect(await statusOf(lobbyRoutes, 'POST', '/api/lobby/leave', { lobbyId })).toBe(200);
        expect(await statusOf(lobbyRoutes, 'POST', '/api/lobby/remove-player', { socketId: 'sock-2' })).toBe(200);
    });

    test('a user cannot remove a player added by someone else', async () => {
        const { lobbyId } = await (await call(lobbyRoutes, 'POST', '/api/lobby/create', { socketId: 'victim' })).json();
        const attacker = token({ id: OTHER_ID, username: 'a#0002', isAdmin: false });
        for (const route of ['remove-player', 'leave']) {
            const res = await call(lobbyRoutes, 'POST', `/api/lobby/${route}`, { socketId: 'victim' }, attacker);
            expect((await res.json()).success).toBe(false);
        }
        expect(await (await call(lobbyRoutes, 'GET', `/api/lobby/${lobbyId}/players`)).json()).toEqual(['victim']);
        expect((await (await call(lobbyRoutes, 'POST', '/api/lobby/leave', { socketId: 'victim' })).json()).success).toBe(true);
    });

    test('rejects missing, non-string or oversized identifiers', async () => {
        expect(await statusOf(lobbyRoutes, 'POST', '/api/lobby/join', {})).toBe(422);
        expect(await statusOf(lobbyRoutes, 'POST', '/api/lobby/join', { lobbyId: { $gt: '' } })).toBe(422);
        expect(await statusOf(lobbyRoutes, 'POST', '/api/lobby/join', { lobbyId: 'x'.repeat(65) })).toBe(422);
        expect(await statusOf(lobbyRoutes, 'POST', '/api/lobby/remove-player', {})).toBe(422);
        expect(await statusOf(lobbyRoutes, 'POST', '/api/lobby/create', { socketId: 42 })).toBe(422);
    });

    test('a lobby id naming an Object prototype property does not resolve to a lobby', async () => {
        const res = await call(lobbyRoutes, 'POST', '/api/lobby/join', { lobbyId: 'constructor', socketId: 's' });
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ success: false });
        expect(await (await call(lobbyRoutes, 'GET', '/api/lobby/__proto__/players')).json()).toEqual([]);
    });

    test('game sessions: reject missing or non-string fields', async () => {
        expect(await statusOf(lobbyRoutes, 'POST', '/api/lobby/session/create', { gameId: 'x' })).toBe(422);
        expect(await statusOf(lobbyRoutes, 'POST', '/api/lobby/session/heartbeat', { sessionToken: { $ne: '' } })).toBe(422);
        expect(await statusOf(lobbyRoutes, 'POST', '/api/lobby/session/end', {})).toBe(422);
    });
});

describe('game-categories routes', () => {
    test('rejects an empty or oversized name and an invalid category id', async () => {
        expect(await statusOf(gameCategoriesRoutes, 'POST', '/api/game-categories', { name: '' })).toBe(422);
        expect(await statusOf(gameCategoriesRoutes, 'POST', '/api/game-categories', { name: 'x'.repeat(51) })).toBe(422);
        expect(await statusOf(gameCategoriesRoutes, 'PUT', '/api/game-categories/not-an-id', { name: 'ok' })).toBe(422);
        expect(await statusOf(gameCategoriesRoutes, 'DELETE', '/api/game-categories/not-an-id')).toBe(422);
        expect(await statusOf(gameCategoriesRoutes, 'POST', `/api/game-categories/${OTHER_ID}/assign`, { gameKey: { $gt: '' } })).toBe(422);
    });
});

describe('game-ownership routes', () => {
    test('rejects operator objects and out-of-range prices', async () => {
        expect(await statusOf(gameOwnershipRoutes, 'POST', '/api/game-ownership/redeem-key', { key: { $ne: '' } })).toBe(422);
        expect(await statusOf(gameOwnershipRoutes, 'POST', '/api/game-ownership/install', {})).toBe(422);
        expect(await statusOf(gameOwnershipRoutes, 'POST', '/api/game-ownership/sell', { gameKey: 'g', askingPrice: -1 })).toBe(422);
        expect(await statusOf(gameOwnershipRoutes, 'POST', '/api/game-ownership/sell', { gameKey: 'g', askingPrice: 100_001 })).toBe(422);
        expect(await statusOf(gameOwnershipRoutes, 'POST', '/api/game-ownership/cancel-sale', { ownershipToken: ['a'] })).toBe(422);
        expect(await statusOf(gameOwnershipRoutes, 'GET', '/api/game-ownership/marketplace?minPrice=abc')).toBe(422);
    });
});

describe('stick-arena routes', () => {
    test('leaderboard: rejects unknown sort keys and out-of-range limits', async () => {
        expect(await statusOf(stickArenaRoutes, 'GET', '/api/stick-arena/leaderboard?sortBy=password')).toBe(422);
        expect(await statusOf(stickArenaRoutes, 'GET', '/api/stick-arena/leaderboard?limit=100000')).toBe(422);
        expect(await statusOf(stickArenaRoutes, 'GET', '/api/stick-arena/leaderboard/top?limit=0')).toBe(422);
        expect(await statusOf(stickArenaRoutes, 'GET', '/api/stick-arena/stats/history?limit=abc')).toBe(422);
        expect(await statusOf(stickArenaRoutes, 'GET', '/api/stick-arena/stats/user/not-an-id')).toBe(422);
    });

    test('match record: rejects malformed ids and stats, and still checks participation', async () => {
        expect(await statusOf(stickArenaRoutes, 'POST', '/api/stick-arena/match/record', { winnerId: { $ne: null }, loserId: OTHER_ID })).toBe(422);
        expect(await statusOf(stickArenaRoutes, 'POST', '/api/stick-arena/match/record', {
            winnerId: USER_ID, loserId: OTHER_ID, winnerStats: { kills: 1e12 }
        })).toBe(422);
        expect(await statusOf(stickArenaRoutes, 'POST', '/api/stick-arena/match/record', { winnerId: OTHER_ID, loserId: THIRD_ID })).toBe(403);
        expect(await statusOf(stickArenaRoutes, 'POST', '/api/stick-arena/match/record', { winnerId: USER_ID, loserId: USER_ID })).toBe(400);
    });
});
