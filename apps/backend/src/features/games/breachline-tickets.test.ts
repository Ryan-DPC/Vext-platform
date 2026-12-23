import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { issueJoinTicket, redeemJoinTicket, setJoinTicketStore, JOIN_TICKET_TTL_MS } from './breachline-tickets';

const SERVER_KEY = 'k'.repeat(40);
const SERVER = '203.0.113.7:7777';
let gamesRoutes: any;
let auth: typeof import('../../utils/auth');
let nextUser = 1;

beforeAll(async () => {
    process.env.JWT_SECRET = 'test-secret-'.padEnd(40, 'x'); // must match the other route tests
    auth = await import('../../utils/auth');
    gamesRoutes = (await import('./games.routes')).gamesRoutes;
});
beforeEach(() => { process.env.BREACHLINE_SERVER_KEY = SERVER_KEY; });
afterEach(() => {
    delete process.env.BREACHLINE_SERVER_KEY;
    setJoinTicketStore(null);
});

const newUser = () => ({ id: String(nextUser++).padStart(24, 'a'), username: 'Ana#0001' });
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    gamesRoutes.handle(new Request(`http://localhost/api/games/breachline/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body)
    })) as Promise<Response>;
const ask = (token: string, body: unknown = { server: SERVER }) => post('join-ticket', body, { authorization: `Bearer ${token}` });
const redeem = (ticket: unknown, key: string | null = SERVER_KEY) =>
    post('join-ticket/redeem', { ticket }, key === null ? {} : { 'x-breachline-server-key': key });

describe('breachline join tickets', () => {
    test('game and access tokens get a ticket that identifies the player once', async () => {
        for (const sign of [auth.signGameToken, auth.signAccessToken]) {
            const user = newUser();
            const { ticket } = await (await ask(sign(user))).json() as any;
            expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
            const first = await redeem(ticket);
            expect(first.status).toBe(200);
            expect(await first.json()).toEqual({ success: true, userId: user.id, username: user.username, server: SERVER });
            expect((await redeem(ticket)).status).toBe(404);
        }
    });

    test('requires a signed-in user and a valid server address', async () => {
        expect((await post('join-ticket', { server: SERVER })).status).toBe(401);
        const token = auth.signGameToken(newUser());
        for (const body of [{}, { server: '' }, { server: { $gt: '' } }, { server: 'x'.repeat(200) }]) {
            expect((await ask(token, body)).status).toBe(422);
        }
    });

    test('is limited per user', async () => {
        const token = auth.signGameToken(newUser());
        for (let i = 0; i < 20; i++) expect((await ask(token)).status).toBe(200);
        expect((await ask(token)).status).toBe(429);
        expect((await ask(auth.signGameToken(newUser()))).status).toBe(200);
    });

    test('redeeming needs the server key, never a user token, and a refusal keeps the ticket', async () => {
        const token = auth.signAccessToken({ ...newUser(), isAdmin: true });
        const { ticket } = await (await ask(token)).json() as any;
        expect((await redeem(ticket, null)).status).toBe(401);
        expect((await redeem(ticket, 'k'.repeat(39))).status).toBe(401);
        expect((await post('join-ticket/redeem', { ticket }, { authorization: `Bearer ${token}` })).status).toBe(401);
        expect((await redeem(ticket)).status).toBe(200);
    });

    test('is disabled without a strong enough key', async () => {
        for (const key of [undefined, '', 'short']) {
            if (key === undefined) delete process.env.BREACHLINE_SERVER_KEY;
            else process.env.BREACHLINE_SERVER_KEY = key;
            expect((await redeem('a'.repeat(43), key ?? '')).status).toBe(503);
        }
    });

    test('rejects malformed and unknown tickets', async () => {
        for (const ticket of ['', 'a'.repeat(42), 'a'.repeat(42) + '*', { $ne: null }, 12]) expect((await redeem(ticket)).status).toBe(422);
        expect((await redeem('a'.repeat(43))).status).toBe(404);
    });

    test('expires', async () => {
        const owner = { userId: 'u', username: 'n', server: SERVER };
        expect(await redeemJoinTicket(await issueJoinTicket(owner, 1_000), 1_000 + JOIN_TICKET_TTL_MS - 1)).toEqual(owner);
        expect(await redeemJoinTicket(await issueJoinTicket(owner, 1_000), 1_000 + JOIN_TICKET_TTL_MS)).toBeNull();
    });

    test('uses the shared store without exposing the ticket, and survives its failure', async () => {
        const owner = { userId: 'u', username: 'n', server: SERVER };
        const stored = new Map<string, string>();
        setJoinTicketStore({
            putOnce: async (k, v) => { stored.set(k, v); return true; },
            takeOnce: async (k) => { const v = stored.get(k) ?? null; stored.delete(k); return v; }
        });
        const ticket = await issueJoinTicket(owner);
        expect([...stored.keys()].join()).not.toContain(ticket);
        expect(await redeemJoinTicket(ticket)).toEqual(owner);
        expect(await redeemJoinTicket(ticket)).toBeNull();

        setJoinTicketStore({ putOnce: async () => { throw new Error('down'); }, takeOnce: async () => { throw new Error('down'); } });
        expect(await redeemJoinTicket(await issueJoinTicket(owner))).toEqual(owner);
    });
});
