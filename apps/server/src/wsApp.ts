import { Elysia, t } from 'elysia';
import { createHash, timingSafeEqual } from 'node:crypto';
import { cors } from '@elysiajs/cors';
import { jwt } from '@elysiajs/jwt';
import { UsersService } from './services/users.service';
import { handleWsMessage, handleWsDisconnect } from './socket.handlers';
import { ConnectionRegistry } from './services/connectionRegistry';

export interface WsAppOptions {
    jwtSecret: string;
    /** Secret of the backend relay; defaults to WS_RELAY_SECRET, then to a value derived from jwtSecret. */
    relaySecret?: string;
    allowedOrigins?: (string | RegExp)[];
    usersService?: Pick<typeof UsersService, 'saveSocketId' | 'removeSocketId' | 'getFriends'>
        & Partial<Pick<typeof UsersService, 'isAppearingOffline'>>;
    onMessage?: (ws: any, message: any) => Promise<void>;
    onDisconnect?: (ws: any) => Promise<void>;
}

/** Accepts only tokens that expire and carry a known type (access or game). */
function isCurrentToken(payload: any): boolean {
    return Boolean(payload)
        && typeof payload.exp === 'number'
        && (payload.typ === 'access' || payload.typ === 'game')
        && Boolean(payload.id || payload.userId);
}

/** Constant-time comparison of the relay secret sent by the backend. */
function isValidRelaySecret(received: string | undefined, expected: string): boolean {
    if (typeof received !== 'string') return false;
    const a = Buffer.from(received);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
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
    const relaySecret = options.relaySecret
        || process.env.WS_RELAY_SECRET
        || createHash('sha256').update(`vext-ws-relay:${jwtSecret}`).digest('hex');

    let currentServer: any = null;
    const getServer = () => app.server ?? currentServer;
    const registry = new ConnectionRegistry();

    /** Tells every friend of `userId` about a presence change. */
    async function notifyFriendsOfStatus(userId: string, status: 'online' | 'offline') {
        // A user who appears offline is never announced: friends already see them offline.
        if (await usersService.isAppearingOffline?.(userId)) return;
        const friends = await usersService.getFriends(userId);
        const message = JSON.stringify({
            type: 'friend:status-changed',
            data: { userId, status }
        });
        friends.forEach((friend: any) => {
            getServer()?.publish(`user:${friend.id}`, message);
        });
    }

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

                // Only short-lived tokens (access, or game for game clients) open a socket.
                if (!isCurrentToken(payload)) {
                    console.log('WS Auth Failed: Invalid token');
                    ws.send(JSON.stringify({ type: 'error', message: 'Invalid token' }));
                    ws.close();
                    return;
                }

                // The client may have gone away while the token was being verified.
                if (ws.data.closed) return;

                const userId = String(payload.userId || payload.id);
                const username = payload.username;

                ws.data.userId = userId;
                ws.data.username = username;
                ws.data.isAdmin = payload.typ === 'access' && payload.isAdmin === true;

                console.log(`🔌 Client connected: ${userId} (${username})`);

                // Subscribe to personal/global topics right away, before any DB access
                ws.subscribe(`user:${userId}`);
                ws.subscribe('global');

                const isFirstConnection = registry.add(userId, ws.id);

                try {
                    await usersService.saveSocketId(userId, ws.id);
                    // A second client (launcher + mobile) does not change the user's presence,
                    // and must not override an "in-game" status shown to friends.
                    if (isFirstConnection) {
                        await notifyFriendsOfStatus(userId, 'online');
                    }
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
            if (ws?.data) ws.data.closed = true;

            await onDisconnect(ws);

            const userId = ws?.data?.userId;
            const username = ws?.data?.username;

            if (userId) {
                console.log(`❌ Client disconnected: ${userId} (${username})`);
                const remaining = registry.remove(userId, ws.id);
                try {
                    if (remaining.length > 0) {
                        // Another client of the same user is still connected: keep the user
                        // online and point the stored socket id to a connection that is alive.
                        await usersService.saveSocketId(userId, remaining[remaining.length - 1]);
                        return;
                    }
                    await usersService.removeSocketId(ws.id);
                    await notifyFriendsOfStatus(userId, 'offline');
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
            if (!isValidRelaySecret(headers['x-internal-secret'], relaySecret)) {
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
