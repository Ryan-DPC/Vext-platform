import { beforeAll, describe, expect, test } from 'bun:test';
import { createHmac } from 'crypto';
import { Elysia } from 'elysia';

/**
 * Two guarantees over every HTTP route of the API:
 *  1. a route that reads a body or a path parameter declares a schema for it;
 *  2. the payloads sent by released clients (desktop, mobile, Breachline) still pass validation.
 */
const SECRET = 'test-secret-'.padEnd(40, 'x'); // must match the other route tests: config/jwt is shared in the process
const ID = '000000000000000000000001';
const PLACEHOLDER = 'x'.repeat(12); // stands for any credential: only its type and length matter
const OTHER_ID = '000000000000000000000002';

type AnyRoute = { method: string; path: string; hooks?: { body?: unknown; params?: unknown } };

/** Routes that read no body, or that check it by hand. The reason is part of the exemption. */
const BODY_EXEMPT: Record<string, string> = {
    'POST /api/webhooks/stripe': 'raw text, authenticated by the Stripe signature',
    'POST /api/users/avatar': 'multipart, checked in the handler',
    'POST /api/chat/send-image': 'multipart, checked in the handler',
    'POST /api/chat/send-voice': 'multipart, checked in the handler',
    'POST /api/groups/:groupId/messages/image': 'multipart, checked in the handler',
    'POST /api/groups/:groupId/messages/voice': 'multipart, checked in the handler',
    'POST /api/updates/publish': 'multipart, publish token, checked in the handler',
    'POST /api/games/files/:slug': 'multipart, publish token, checked in the handler',
    'POST /api/auth/game-token': 'no input',
    'POST /api/users/me/badges/evaluate': 'no input',
    'POST /api/friends/reject/:id': 'no body',
    'POST /api/chat/mark-read/:messageId': 'no body',
    'POST /api/finance/stripe/connect/dashboard': 'no input',
    'POST /api/admin/sync-games': 'no input',
    'POST /api/admin/sync-db': 'no input',
    'POST /api/admin/test-bot': 'no input',
    'POST /api/groups/invites/:token/accept': 'no body',
    'POST /api/groups/invites/:token/decline': 'no body',
    'POST /api/groups/:groupId/leave': 'no body',
    'POST /api/steam/link/start': 'no input',
    'POST /api/steam-catalog/sync': 'no input',
    'POST /api/platforms/epic/link/start': 'no input',
    'POST /api/notifications/read-all': 'no input',
    'POST /api/notifications/:id/read': 'no body'
};

const PARAMS_EXEMPT: Record<string, string> = {
    'POST /api/groups/:groupId/messages/image': 'answers 400 from the handler',
    'POST /api/groups/:groupId/messages/voice': 'answers 400 from the handler',
    'POST /api/groups/:groupId/messages/sticker': 'answers 400 from the handler',
    'GET /api/games/files/:slug/:name': 'strict patterns in the handler',
    'POST /api/games/files/:slug': 'strict patterns in the handler',
    'GET /api/updates/files/:name': 'strict pattern in the handler'
};

let app: Elysia<any, any, any, any, any, any, any>;
let validated: Elysia<any, any, any, any, any, any, any>;

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function accessToken() {
    const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ typ: 'access', id: ID, username: 'u#0001', isAdmin: true, exp: Math.floor(Date.now() / 1000) + 3600 })}`;
    return `${head}.${createHmac('sha256', SECRET).update(head).digest('base64url')}`;
}

beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    const modules = await Promise.all([
        import('./auth/auth.routes'), import('./auth/qr-auth.routes'), import('./users/users.routes'),
        import('./games/games.routes'), import('./friends/friends.routes'), import('./library/library.routes'),
        import('./stick-arena/stick-arena.routes'), import('./chat/chat.routes'), import('./items/items.routes'),
        import('./finance/stripe-webhook.routes'), import('./finance/finance.routes'), import('./lobby/lobby.routes'),
        import('./game-categories/game-categories.routes'), import('./game-ownership/game-ownership.routes'),
        import('./reviews/reviews.routes'), import('./stats/stats.routes'), import('./admin/admin.routes'),
        import('./groups/groups.routes'), import('./steam/steam.routes'), import('./platforms/platforms.routes'),
        import('./updates/updates.routes'), import('./games/game-files.routes'), import('./steam-catalog/steam-catalog.routes'),
        import('./artwork/artwork.routes'), import('./presence/presence.routes'), import('./notifications/notifications.routes')
    ]);
    app = new Elysia();
    for (const module of modules) {
        const routes = Object.entries(module).find(([name]) => name.endsWith('Routes') && !name.startsWith('create'));
        app.use(routes![1] as any);
    }

    // Same schemas with inert handlers: a 200 means "accepted by the validation", without a database.
    validated = new Elysia();
    for (const route of app.routes as AnyRoute[]) {
        const { body, params, query } = (route.hooks ?? {}) as Record<string, any>;
        validated.route(route.method, route.path, () => 'accepted', { body, params, query } as any);
    }
});

const statusOf = async (method: string, path: string, body?: unknown) => (await validated.handle(new Request(`http://localhost/api${path}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
}))).status;

describe('every route declares its inputs', () => {
    test('index.ts mounts no route file missing from this test', async () => {
        const index = await Bun.file(new URL('../index.ts', import.meta.url).pathname).text();
        const mounted = [...index.matchAll(/from '\.\/(features\/[^']+\.routes)'/g)].map((match) => match[1]);
        const source = await Bun.file(import.meta.path).text();
        for (const file of mounted) expect(source).toContain(`import('./${file!.replace('features/', '')}')`);
    });

    test('body schema on every writing route', () => {
        const missing = (app.routes as AnyRoute[])
            .filter((route) => ['POST', 'PUT', 'PATCH'].includes(route.method) && !route.hooks?.body)
            .map((route) => `${route.method} ${route.path}`)
            .filter((name) => !BODY_EXEMPT[name]);
        expect(missing).toEqual([]);
    });

    test('params schema on every route with a path parameter', () => {
        const missing = (app.routes as AnyRoute[])
            .filter((route) => route.path.includes(':') && !route.hooks?.params)
            .map((route) => `${route.method} ${route.path}`)
            .filter((name) => !PARAMS_EXEMPT[name]);
        expect(missing).toEqual([]);
    });

    test('no exemption is stale', () => {
        const names = new Set((app.routes as AnyRoute[]).map((route) => `${route.method} ${route.path}`));
        for (const name of [...Object.keys(BODY_EXEMPT), ...Object.keys(PARAMS_EXEMPT)]) expect(names).toContain(name);
    });
});

describe('payloads of released clients are accepted', () => {
    const links = { twitter: '@ryan', discord: 'ryan#0000', website: '' };
    const flags = { email_updates: true, push_notifications: false, marketing_emails: false };
    const accepted: [string, string, unknown?][] = [
        // Desktop launcher
        ['POST', '/auth/login', { username: 'ryan#0001', password: PLACEHOLDER }],
        ['POST', '/auth/register', { username: 'ryan', tag: '0001', email: 'a@b.ch', password: PLACEHOLDER, profile_pic: 'ignored' }],
        ['POST', '/auth/verify-code', { email: 'a@b.ch', code: '123456' }],
        ['POST', '/auth/resend-code', { email: 'a@b.ch', purpose: 'email_verify' }],
        ['POST', '/auth/qr/session', { deviceName: 'VEXT Launcher (Windows)', platform: 'Windows · Tauri' }],
        ['POST', '/auth/qr/session'],
        ['PUT', '/users/me', { username: 'ryan#0001', bio: '' }],
        ['PUT', '/users/me', { language: 'French', social_links: links, notification_preferences: flags }],
        ['PUT', '/users/me', { social_links: { twitter: null, discord: null, website: null } }],
        ['GET', '/users/search?q=ry'],
        ['POST', '/users/wishlist', { gameId: 'breachline-overclock' }],
        ['GET', '/games/all'],
        ['GET', '/games/search?q=&minPrice=&maxPrice=&genre=&sort=price_asc'],
        ['GET', '/games/breachline-overclock/manifest'],
        ['POST', '/library/purchase-game', { gameId: 'breachline-overclock', price: 0 }],
        ['POST', '/library/purchase-used', { ownershipToken: 'ABCD-EFGH-JKLM', sellerId: OTHER_ID }],
        ['GET', '/library/marketplace?minPrice=&maxPrice=20.5&genre=&sort='],
        ['POST', '/stats/session/start', { gameId: 'breachline-overclock' }],
        ['POST', '/stats/session/end', { sessionId: ID }],
        ['GET', '/stats/breachline-overclock'],
        ['POST', '/groups/create', { name: 'Team', description: '' }],
        ['GET', `/groups/${ID}/messages`],
        ['POST', `/groups/${ID}/invite`, { friendId: OTHER_ID }],
        ['POST', '/friends/add', { friendId: OTHER_ID }],
        ['POST', `/friends/reject/${ID}`],
        ['POST', '/items/purchase', { itemId: ID }],
        ['GET', '/items/store?type=badge'],
        ['GET', '/finance/history'],
        ['POST', '/finance/stripe/checkout', { amount: 10, currency: 'CHF' }],
        ['POST', '/finance/deposit', { amount: '10', currency: 'CHF', method: 'CREDIT_CARD' }],
        ['POST', '/finance/stripe/connect/onboard', { country: 'CH' }],
        ['GET', '/finance/stripe/session/cs_test_a1B2c3'],
        ['GET', '/steam/owned-games?refresh=1'],
        ['GET', '/steam-catalog/browse?sort=trending&page=2&limit=48'],
        ['GET', '/steam-catalog/app/730'],
        ['POST', '/steam-catalog/images', { appids: [730, '570'] }],
        ['POST', '/platforms/epic/link', { epic_id: 'local', epic_username: 'Epic Games (Local)' }],
        ['POST', '/admin/sync-games', { force: true }],
        // Mobile app
        ['PUT', '/users/me', { notification_preferences: flags }],
        ['POST', '/users/me/push-token', { token: 'ExponentPushToken[abc]', platform: 'ios', locale: 'fr' }],
        ['POST', '/groups/create', { name: 'Team' }],
        // Breachline
        ['POST', '/games/breachline/rooms', { port: 7777 }],
        ['GET', '/games/breachline/rooms/ABC234'],
        ['POST', '/games/breachline/join-ticket', { server: '203.0.113.7:7777' }],
        ['POST', '/games/breachline/match-results', { matchId: 'a'.repeat(32), team0Score: 5, team1Score: 3, players: [{ userId: ID, team: 0 }, { userId: OTHER_ID, team: 1 }] }],
        ['POST', '/stats/match', { gameKey: 'breachline-overclock', outcome: 'win', teamScore: 13, opponentScore: 7 }],
        ['POST', '/bots/presence', { status: 'in-game', gameName: 'Breachline' }]
    ];
    for (const [method, path, body] of accepted) {
        test(`${method} ${path} ${body ? JSON.stringify(body).slice(0, 60) : ''}`, async () => {
            expect(await statusOf(method, path, body)).toBe(200);
        });
    }

    test('the confirmation page form (urlencoded) is accepted', async () => {
        const res = await validated.handle(new Request('http://localhost/api/auth/verify-email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'token=abc_DEF-123'
        }));
        expect(res.status).toBe(200);
    });
});

describe('malformed payloads are rejected', () => {
    const operator = { $gt: '' };
    const rejected: [string, string, unknown?][] = [
        ['POST', '/friends/add', { friendId: operator }],
        ['POST', '/friends/accept', { requestId: 'abc' }],
        ['DELETE', '/friends/not-an-id'],
        ['GET', '/users/not-an-id'],
        ['PUT', '/users/me', { bio: 'x'.repeat(2001) }],
        ['PUT', '/users/me', { social_links: 'https://x.ch' }],
        ['PUT', '/users/me', { social_links: {} }],
        ['PUT', '/users/me', { notification_preferences: null }],
        ['PUT', '/users/me', { notification_preferences: { email_updates: 'maybe' } }],
        ['POST', '/users/wishlist', { gameId: 'x'.repeat(129) }],
        ['PUT', '/users/elo', { newElo: -1 }],
        ['GET', '/finance/history?limit=1000000'],
        ['GET', '/finance/history?page=0'],
        ['GET', `/groups/${ID}/messages?limit=0`],
        ['GET', `/groups/${ID}/messages?limit=abc`],
        ['POST', '/groups/create', { name: 'x'.repeat(101) }],
        ['POST', '/groups/create', { name: 'Team', iconUrl: 'javascript:alert(1)' }],
        ['POST', '/finance/withdraw', { amount: { $gt: 0 }, currency: 'CHF' }],
        ['POST', '/library/purchase', { gameId: operator }],
        ['POST', '/library/keys/generate', { gameId: ID, quantity: 1.5 }],
        ['POST', '/library/keys/generate', { gameId: ID, quantity: 1, purpose: 'other' }],
        ['GET', '/library/marketplace?minPrice=abc'],
        ['POST', '/library/add-manual', { gameKey: 'ABCD-EFGH-JKLM', gameData: { exe_path: operator } }],
        ['POST', '/games/add', { game_name: 'Game', folder_name: '../etc' }],
        ['POST', '/games/add', { game_name: 'Game', folder_name: 'game', price: -5 }],
        ['POST', '/games/update', { gameId: 'game', version: '1.0.0', zipUrl: 'file:///etc/passwd' }],
        ['POST', '/items/purchase', { itemId: operator }],
        ['POST', '/stats/session/end', { sessionId: 'abc' }],
        ['POST', '/auth/login', { username: operator, password: PLACEHOLDER }],
        ['POST', '/auth/verify-code', { email: 'a@b.ch', code: '123456', purpose: 'other' }]
    ];
    for (const [method, path, body] of rejected) {
        test(`${method} ${path.slice(0, 60)} ${body ? JSON.stringify(body).slice(0, 60) : ''}`, async () => {
            expect(await statusOf(method, path, body)).toBe(422);
        });
    }

    test('the real app applies the schemas before reaching the database', async () => {
        const res = await app.handle(new Request('http://localhost/api/friends/add', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken()}` },
            body: JSON.stringify({ friendId: operator })
        }));
        expect(res.status).toBe(422);
    });
});
