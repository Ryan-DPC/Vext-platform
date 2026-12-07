import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { Elysia } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { createWsApp } from './wsApp';

const TEST_JWT_SECRET = 'test_ws_app_jwt_secret_at_least_32_characters_long';

async function signTestJwt(payload: { id: string; username: string; isAdmin?: boolean }): Promise<string> {
    let signed = '';
    const helper = new Elysia()
        .use(jwt({ name: 'jwt', secret: TEST_JWT_SECRET }))
        .get('/sign', async ({ jwt }) => {
            signed = await jwt.sign(payload);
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
});
