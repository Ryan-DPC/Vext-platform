import { Elysia, t } from 'elysia';
import { createHash } from 'node:crypto';
import { cors } from '@elysiajs/cors';
import { jwt } from '@elysiajs/jwt';
import { UsersService } from './services/users.service';
import { handleWsMessage, handleWsDisconnect } from './socket.handlers';

export interface WsAppOptions {
    jwtSecret: string;
    allowedOrigins?: (string | RegExp)[];
    usersService?: Pick<typeof UsersService, 'saveSocketId' | 'removeSocketId' | 'getFriends'>;
    onMessage?: (ws: any, message: any) => Promise<void>;
    onDisconnect?: (ws: any) => Promise<void>;
}

/**
 * Construit l'application Elysia WebSocket (montée sur `/` et `/ws` pour supporter
 * les clients desktop historiques et l'application mobile Expo).
 */
export function createWsApp(options: WsAppOptions) {
    const {
        jwtSecret,
        allowedOrigins = [],
        usersService = UsersService,
        onMessage = handleWsMessage,
        onDisconnect = handleWsDisconnect
    } = options;

    let currentServer: any = null;
    const getServer = () => app.server ?? currentServer;

    const wsHandlers = {
        async open(ws: any) {
            try {
                const query = ws?.data?.query;
                const headers = ws?.data?.headers;
                const token = query?.token || headers?.['authorization'];

                if (!token) {
                    console.log('WS Auth Failed: No token found');
                    ws.send(JSON.stringify({ type: 'error', message: 'Authentication required' }));
                    ws.close();
                    return;
                }

                const jwtTool = ws?.data?.jwt;
                if (!jwtTool) {
                    console.error('WS Error: JWT plugin not found on ws.data');
                    ws.close();
                    return;
                }

                const rawToken = typeof token === 'string' && token.startsWith('Bearer ')
                    ? token.slice(7)
                    : token;
                const payload = await jwtTool.verify(rawToken);

                if (!payload) {
                    console.log('WS Auth Failed: Invalid token');
                    ws.send(JSON.stringify({ type: 'error', message: 'Invalid token' }));
                    ws.close();
                    return;
                }

                const userId = String(payload.userId || payload.id);
                const username = payload.username;

                ws.data.userId = userId;
                ws.data.username = username;
                ws.data.isAdmin = !!payload.isAdmin;

                console.log(`🔌 Client connected: ${userId} (${username})`);

                // Abonner immédiatement aux topics personnels/globaux avant tout accès DB
                ws.subscribe(`user:${userId}`);
                ws.subscribe('global');

                try {
                    await usersService.saveSocketId(userId, ws.id);
                    const friends = await usersService.getFriends(userId);
                    friends.forEach((friend: any) => {
                        getServer()?.publish(`user:${friend.id}`, JSON.stringify({
                            type: 'friend:status-changed',
                            data: {
                                userId,
                                status: 'online'
                            }
                        }));
                    });
                } catch (err) {
                    console.error('Error notifying friends:', err);
                }
            } catch (err) {
                console.error('WS Open Error:', err);
                ws.close();
            }
        },

        async message(ws: any, message: any) {
            await onMessage(ws, message);
        },

        async close(ws: any) {
            await onDisconnect(ws);

            const userId = ws?.data?.userId;
            const username = ws?.data?.username;

            if (userId) {
                console.log(`❌ Client disconnected: ${userId} (${username})`);
                try {
                    await usersService.removeSocketId(ws.id);
                    const friends = await usersService.getFriends(userId);
                    friends.forEach((friend: any) => {
                        getServer()?.publish(`user:${friend.id}`, JSON.stringify({
                            type: 'friend:status-changed',
                            data: {
                                userId,
                                status: 'offline'
                            }
                        }));
                    });
                } catch (err) {
                    console.error('Error notifying friends offline:', err);
                }
            }
        }
    };

    const app = new Elysia()
        .use(cors({
            origin: allowedOrigins,
            credentials: true
        }))
        .use(jwt({
            name: 'jwt',
            secret: jwtSecret
        }))
        .get('/health', () => ({ ok: true, service: 'vext-ws' }))
        // Relais interne : le backend publie un événement vers des topics `user:<id>`
        .post('/internal/publish', ({ body, headers, set }) => {
            const expected = createHash('sha256').update(`vext-ws-relay:${jwtSecret}`).digest('hex');
            if (headers['x-internal-secret'] !== expected) {
                set.status = 403;
                return { ok: false };
            }
            const { topics, type, data } = body as { topics: string[]; type: string; data: unknown };
            const message = JSON.stringify({ type, data });
            let sent = 0;
            for (const topic of (topics || []).slice(0, 500)) {
                if (typeof topic === 'string' && topic.startsWith('user:')) {
                    getServer()?.publish(topic, message);
                    sent++;
                }
            }
            return { ok: true, sent };
        }, {
            body: t.Object({ topics: t.Array(t.String()), type: t.String(), data: t.Any() })
        })
        .ws('/', wsHandlers)
        .ws('/ws', wsHandlers);

    return {
        app,
        attachServer: (srv: any) => {
            currentServer = srv;
        }
    };
}
