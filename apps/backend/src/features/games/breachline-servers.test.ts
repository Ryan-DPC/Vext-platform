import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { announceServer, clearServers, listServers, SERVER_TTL_MS, type GameServerStatus } from './breachline-servers';

const SERVER_KEY = 'k'.repeat(40);
const status: GameServerStatus = { address: '203.0.113.7:7777', players: 3, maxPlayers: 10, inMatch: false, protocolVersion: 2 };
let gamesRoutes: any;
let auth: typeof import('../../utils/auth');
let nextIp = 1;

beforeAll(async () => {
    process.env.JWT_SECRET = 'test-secret-'.padEnd(40, 'x'); // must match the other route tests
    auth = await import('../../utils/auth');
    gamesRoutes = (await import('./games.routes')).gamesRoutes;
});
beforeEach(() => { process.env.BREACHLINE_SERVER_KEY = SERVER_KEY; });
afterEach(() => {
    delete process.env.BREACHLINE_SERVER_KEY;
    clearServers();
});

const announce = (body: unknown, headers: Record<string, string> = { 'x-breachline-server-key': SERVER_KEY }) =>
    gamesRoutes.handle(new Request('http://localhost/api/games/breachline/servers', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body)
    })) as Promise<Response>;
const list = (ip = `198.51.100.${nextIp++}`) =>
    gamesRoutes.handle(new Request('http://localhost/api/games/breachline/servers', { headers: { 'x-forwarded-for': ip } })) as Promise<Response>;

describe('breachline dedicated servers', () => {
    test('an announced server is listed, and a new announcement updates it', async () => {
        expect(await (await list()).json()).toEqual({ success: true, servers: [] });
        expect((await announce(status)).status).toBe(200);
        expect((await announce({ ...status, players: 4, inMatch: true })).status).toBe(200);
        expect(await (await list()).json()).toEqual({ success: true, servers: [{ ...status, players: 4, inMatch: true }] });
    });

    test('announcing needs the server key, never a user token', async () => {
        const token = auth.signAccessToken({ id: 'a'.repeat(24), username: 'Ana#0001', isAdmin: true });
        expect((await announce(status, {})).status).toBe(401);
        expect((await announce(status, { 'x-breachline-server-key': 'k'.repeat(39) })).status).toBe(401);
        expect((await announce(status, { authorization: `Bearer ${token}` })).status).toBe(401);
        expect(auth.isGameTokenAllowed('POST', '/api/games/breachline/servers')).toBe(false);
        delete process.env.BREACHLINE_SERVER_KEY;
        expect((await announce(status)).status).toBe(503);
        expect(listServers()).toEqual([]);
    });

    test.each([
        ['an address without a port', { ...status, address: '203.0.113.7' }],
        ['an address with a path', { ...status, address: '203.0.113.7:7777/x' }],
        ['an address with a space', { ...status, address: 'a b:7777' }],
        ['a reserved port', { ...status, address: '203.0.113.7:80' }],
        ['negative players', { ...status, players: -1 }],
        ['no capacity', { ...status, maxPlayers: 0 }],
        ['a missing protocol version', { ...status, protocolVersion: undefined }]
    ])('rejects %s', async (_label, body) => {
        expect((await announce(body)).status).toBe(422);
        expect(listServers()).toEqual([]);
    });

    test('a server that stops announcing itself disappears', () => {
        announceServer(status, 1_000);
        expect(listServers(1_000 + SERVER_TTL_MS - 1)).toEqual([status]);
        expect(listServers(1_000 + SERVER_TTL_MS)).toEqual([]);
    });

    test('a busy server with free places comes first, a full one last', () => {
        for (const [address, players] of [['empty:7777', 0], ['full:7777', 10], ['busy:7777', 6]] as const) announceServer({ ...status, address, players });
        expect(listServers().map((s) => s.address)).toEqual(['busy:7777', 'empty:7777', 'full:7777']);
    });

    test('reading the list is limited per address', async () => {
        for (let i = 0; i < 60; i++) expect((await list('192.0.2.1')).status).toBe(200);
        expect((await list('192.0.2.1')).status).toBe(429);
        expect((await list('192.0.2.2')).status).toBe(200);
    });
});
