import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { Elysia } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { createWsApp } from './wsApp';

const TEST_JWT_SECRET = 'test_ws_app_jwt_secret_at_least_32_characters_long';

async function signTestJwt(
    payload: { id: string; username: string; isAdmin?: boolean },
    claims: Record<string, unknown> = { typ: 'access', exp: Math.floor(Date.now() / 1000) + 3600 }
): Promise<string> {
    let signed = '';
    const helper = new Elysia()
        .use(jwt({ name: 'jwt', secret: TEST_JWT_SECRET }))
        .get('/sign', async ({ jwt }) => {
            signed = await jwt.sign({ ...payload, ...claims } as any);
            return { token: signed };
        });
    await helper.handle(new Request('http://localhost/sign'));
    return signed;
}

describe('createWsApp (/ and /ws)', () => {
    let appInstance: ReturnType<typeof createWsApp>['app'] | null = null;
    let port = 0;
    const socketsToCleanup: WebSocket[] = [];
    const receivedMessages: Array<{ type: string; data: unknown }> = [];

    beforeAll(() => {
        const stubUsersService = {
            saveSocketId: async () => undefined,
            removeSocketId: async () => undefined,
            getFriends: async () => []
        };

        const { app, attachServer } = createWsApp({
            jwtSecret: TEST_JWT_SECRET,
            allowedOrigins: ['http://localhost:8081'],
            usersService: stubUsersService,
            onMessage: async (ws, message) => {
                receivedMessages.push(typeof message === 'string' ? JSON.parse(message) : message);
                ws.send(JSON.stringify({ type: 'ack', data: message }));
            },
            onDisconnect: async () => undefined
        });

        appInstance = app;
        app.listen(0);
        attachServer(app.server);
        port = app.server!.port!;
    });

    afterAll(() => {
        for (const ws of socketsToCleanup) {
            try {
                if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
                    ws.close();
                }
            } catch {
                // ignore
            }
        }
        try {
            appInstance?.server?.stop(true);
            (appInstance?.server as any)?.unref?.();
        } catch {
            // ignore
        }
    });

    test('GET /health répond 200 ok', async () => {
        const res = await fetch(`http://127.0.0.1:${port}/health`, {
            headers: { Connection: 'close' }
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { ok: boolean; service: string };
        expect(body).toEqual({ ok: true, service: 'vext-ws' });
    });

    test('/internal/publish refuses a wrong relay secret', async () => {
        const res = await fetch(`http://127.0.0.1:${port}/internal/publish`, {
            method: 'POST',
            headers: { Connection: 'close', 'Content-Type': 'application/json', 'x-internal-secret': 'wrong' },
            body: JSON.stringify({ topics: ['user:x'], type: 't', data: {} })
        });
        expect(res.status).toBe(403);
    });

    test('ws://.../ws?token=<JWT> s’ouvre, reste connecté et reçoit les messages relayés /internal/publish', async () => {
        const validToken = await signTestJwt({ id: 'user-mobile-1', username: 'MobileTester#0001' });

        const pushed = await new Promise<any>((resolve, reject) => {
            const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(validToken)}`);
            socketsToCleanup.push(ws);

            const timer = setTimeout(() => reject(new Error('WS timeout on /ws')), 4000);

            ws.onopen = async () => {
                expect(ws.readyState).toBe(WebSocket.OPEN);
                const secretHash = createHash('sha256')
                    .update(`vext-ws-relay:${TEST_JWT_SECRET}`)
                    .digest('hex');

                const pubRes = await fetch(`http://127.0.0.1:${port}/internal/publish`, {
                    method: 'POST',
                    headers: {
                        Connection: 'close',
                        'Content-Type': 'application/json',
                        'x-internal-secret': secretHash
                    },
                    body: JSON.stringify({
                        topics: ['user:user-mobile-1'],
                        type: 'chat:message-received',
                        data: { content: 'ping mobile' }
                    })
                });
                expect(pubRes.status).toBe(200);
            };

            ws.onmessage = (event) => {
                clearTimeout(timer);
                const data = JSON.parse(String(event.data));
                ws.close();
                resolve(data);
            };

            ws.onerror = () => {
                clearTimeout(timer);
                reject(new Error('WS error on /ws'));
            };
        });

        expect(pushed).toEqual({
            type: 'chat:message-received',
            data: { content: 'ping mobile' }
        });
    });

    test('ws://.../?token=<JWT> (chemin historique) s’ouvre aussi proprement', async () => {
        const validToken = await signTestJwt({ id: 'user-desktop-1', username: 'DesktopTester#0002' });

        await new Promise<void>((resolve, reject) => {
            const ws = new WebSocket(`ws://127.0.0.1:${port}/?token=${encodeURIComponent(validToken)}`);
            socketsToCleanup.push(ws);
            const timer = setTimeout(() => reject(new Error('WS timeout on /')), 4000);

            ws.onopen = () => {
                clearTimeout(timer);
                expect(ws.readyState).toBe(WebSocket.OPEN);
                ws.close();
                resolve();
            };

            ws.onerror = () => {
                clearTimeout(timer);
                reject(new Error('WS error on /'));
            };
        });
    });

    test('ws://.../ws?token=invalide envoie une erreur puis ferme la connexion', async () => {
        const result = await new Promise<{ msg: any; closed: boolean }>((resolve, reject) => {
            const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=invalid-jwt-token`);
            socketsToCleanup.push(ws);
            let received: any = null;
            const timer = setTimeout(() => reject(new Error('Expected close on invalid token')), 4000);

            ws.onmessage = (event) => {
                received = JSON.parse(String(event.data));
            };

            ws.onclose = () => {
                clearTimeout(timer);
                resolve({ msg: received, closed: true });
            };

            ws.onerror = () => {
                clearTimeout(timer);
                resolve({ msg: received, closed: true });
            };
        });

        expect(result.closed).toBe(true);
        expect(result.msg).toEqual({ type: 'error', message: 'Invalid token' });
    });

    test('a token without expiry (issued before short-lived tokens) is refused', async () => {
        const legacyToken = await signTestJwt({ id: 'legacy-user', username: 'Legacy#0001' }, {});
        const msg = await new Promise<any>((resolve, reject) => {
            const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${legacyToken}`);
            socketsToCleanup.push(ws);
            let received: any = null;
            const timer = setTimeout(() => reject(new Error('Expected close on legacy token')), 4000);
            ws.onmessage = (event) => { received = JSON.parse(String(event.data)); };
            ws.onclose = () => { clearTimeout(timer); resolve(received); };
        });
        expect(msg).toEqual({ type: 'error', message: 'Invalid token' });
    });
});

describe('createWsApp presence with several clients per user', () => {
    let appInstance: ReturnType<typeof createWsApp>['app'] | null = null;
    let port = 0;
    const openSockets: WebSocket[] = [];
    const savedSocketIds: string[] = [];
    const removedSocketIds: string[] = [];

    beforeAll(() => {
        const { app, attachServer } = createWsApp({
            jwtSecret: TEST_JWT_SECRET,
            usersService: {
                saveSocketId: async (_userId: string, socketId: string) => {
                    savedSocketIds.push(socketId);
                },
                removeSocketId: async (socketId: string) => {
                    removedSocketIds.push(socketId);
                },
                getFriends: async (userId: string) =>
                    userId === 'multi-user' || userId === 'hidden-user' ? [{ id: 'watcher' }] : [],
                isAppearingOffline: async (userId: string) => userId === 'hidden-user'
            },
            onMessage: async () => undefined,
            onDisconnect: async () => undefined
        });
        appInstance = app;
        app.listen(0);
        attachServer(app.server);
        port = app.server!.port!;
    });

    afterAll(() => {
        for (const ws of openSockets) {
            try {
                ws.close();
            } catch {
                // ignore
            }
        }
        try {
            appInstance?.server?.stop(true);
        } catch {
            // ignore
        }
    });

    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    async function connect(id: string, onMessage?: (msg: any) => void): Promise<WebSocket> {
        const token = await signTestJwt({ id, username: `${id}#0001` });
        return new Promise((resolve, reject) => {
            const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`);
            openSockets.push(ws);
            const timer = setTimeout(() => reject(new Error(`WS timeout for ${id}`)), 4000);
            ws.onmessage = (event) => onMessage?.(JSON.parse(String(event.data)));
            ws.onopen = () => {
                clearTimeout(timer);
                resolve(ws);
            };
            ws.onerror = () => {
                clearTimeout(timer);
                reject(new Error(`WS error for ${id}`));
            };
        });
    }

    test('announces online once and offline only when the last client closes', async () => {
        const statuses: string[] = [];
        await connect('watcher', (msg) => {
            if (msg.type === 'friend:status-changed' && msg.data.userId === 'multi-user') {
                statuses.push(msg.data.status);
            }
        });

        const launcher = await connect('multi-user');
        await wait(150);
        const mobile = await connect('multi-user');
        await wait(150);
        expect(statuses).toEqual(['online']);

        launcher.close();
        await wait(250);
        expect(statuses).toEqual(['online']);
        expect(removedSocketIds).toEqual([]);

        mobile.close();
        await wait(250);
        expect(statuses).toEqual(['online', 'offline']);
        expect(removedSocketIds.length).toBe(1);
        // The socket id stored when the launcher left points to the mobile connection,
        // which is the one removed at the end.
        expect(removedSocketIds[0]).toBe(savedSocketIds[savedSocketIds.length - 1]);
    });

    test('never announces a user who appears offline', async () => {
        const statuses: string[] = [];
        await connect('watcher', (msg) => {
            if (msg.type === 'friend:status-changed' && msg.data.userId === 'hidden-user') {
                statuses.push(msg.data.status);
            }
        });

        const hidden = await connect('hidden-user');
        await wait(150);
        hidden.close();
        await wait(250);
        expect(statuses).toEqual([]);
    });
});
