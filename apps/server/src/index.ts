import { Elysia, t } from 'elysia';
import { createHash } from 'node:crypto';
import dotenv from 'dotenv';
dotenv.config();
import { cors } from '@elysiajs/cors';
import { jwt } from '@elysiajs/jwt';
import { connectDB } from './config/db';
import { UsersService } from './services/users.service';
import { setWebSocketServer } from './services/websocket.service';
import { handleWsMessage, handleWsDisconnect } from './socket.handlers';
import { VersionCheckerJob } from './jobs/version-checker.job';

// Initialize and start VersionChecker
const versionChecker = new VersionCheckerJob();
versionChecker.start();

const PORT = process.env.PORT || 3002;

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32 || JWT_SECRET === 'default_secret') {
    throw new Error("JWT_SECRET est absent ou trop faible (32 caractères minimum).");
}

// Connect Database
await connectDB();

// Origines autorisées : app Tauri, dev local, plus CORS_ORIGINS (liste séparée par des virgules)
const ALLOWED_ORIGINS: (string | RegExp)[] = [
    'tauri://localhost',
    'http://tauri.localhost',
    'https://tauri.localhost',
    'http://localhost:5173',
    'http://localhost:8081',
    ...(process.env.CORS_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean)
];

const app = new Elysia()
    .use(cors({
        origin: ALLOWED_ORIGINS,
        credentials: true
    }))
    .use(jwt({
        name: 'jwt',
        secret: JWT_SECRET
    }))
    // Relais interne : le backend publie un événement vers des topics `user:<id>`
    .post('/internal/publish', ({ body, headers, set }) => {
        const expected = createHash('sha256').update(`vext-ws-relay:${JWT_SECRET}`).digest('hex');
        if (headers['x-internal-secret'] !== expected) {
            set.status = 403;
            return { ok: false };
        }
        const { topics, type, data } = body as { topics: string[]; type: string; data: unknown };
        const message = JSON.stringify({ type, data });
        let sent = 0;
        for (const topic of (topics || []).slice(0, 500)) {
            if (typeof topic === 'string' && topic.startsWith('user:')) {
                app.server?.publish(topic, message);
                sent++;
            }
        }
        return { ok: true, sent };
    }, {
        body: t.Object({ topics: t.Array(t.String()), type: t.String(), data: t.Any() })
    })
    .ws('/', {
        async open(ws) {
            try {
                // console.log('WS Open - Data keys:', Object.keys((ws as any).data || {}));
                const query = (ws as any).data?.query;
                const headers = (ws as any).data?.headers;

                // console.log('WS Query:', query);

                const token = query?.token || headers?.['authorization'];

                if (!token) {
                    console.log('WS Auth Failed: No token found');
                    ws.send(JSON.stringify({ type: 'error', message: 'Authentication required' }));
                    ws.close();
                    return;
                }

                // Verify Token
                const jwtTool = (ws as any).data.jwt;
                if (!jwtTool) {
                    console.error('WS Error: JWT plugin not found on ws.data');
                    console.log('Available keys:', Object.keys((ws as any).data || {}));
                    ws.close();
                    return;
                }

                const payload = await jwtTool.verify(token.startsWith?.('Bearer ') ? token.slice(7) : token);

                if (!payload) {
                    console.log('WS Auth Failed: Invalid token');
                    ws.send(JSON.stringify({ type: 'error', message: 'Invalid token' }));
                    ws.close();
                    return;
                }

                const userId = payload.userId || payload.id;
                const username = payload.username;

                // Store in ws.data
                (ws as any).data.userId = userId;
                (ws as any).data.username = username;
                (ws as any).data.isAdmin = !!payload.isAdmin;

                console.log(`🔌 Client connected: ${userId} (${username})`);

                // Save Socket ID
                await UsersService.saveSocketId(userId, ws.id);

                // Notify Friends (Online)
                try {
                    const friends = await UsersService.getFriends(userId);
                    // We need a way to publish to friends. 
                    // In Elysia/Bun, we can publish to a topic.
                    // Let's assume friends are subscribed to their own userId topic "user:{friendId}"

                    // But wait, in handleWsOpen (backend-elysia), we subscribe users to their own ID.
                    // We need to do the same here.
                    // Subscribe to user's personal topic for private messages
                    ws.subscribe(`user:${userId}`);

                    // Subscribe to global topic for broadcast messages
                    ws.subscribe('global');

                    friends.forEach((friend: any) => {
                        app.server?.publish(`user:${friend.id}`, JSON.stringify({
                            type: 'friend:status-changed',
                            data: {
                                userId: userId,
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

        async message(ws, message) {
            await handleWsMessage(ws, message);
        },

        async close(ws) {
            await handleWsDisconnect(ws);

            const userId = (ws as any).data.userId;
            const username = (ws as any).data.username;

            if (userId) {
                console.log(`❌ Client disconnected: ${userId} (${username})`);
                await UsersService.removeSocketId(ws.id);

                // Notify Friends (Offline)
                try {
                    const friends = await UsersService.getFriends(userId);
                    friends.forEach((friend: any) => {
                        app.server?.publish(`user:${friend.id}`, JSON.stringify({
                            type: 'friend:status-changed',
                            data: {
                                userId: userId,
                                status: 'offline'
                            }
                        }));
                    });
                } catch (err) {
                    console.error('Error notifying friends offline:', err);
                }
            }
        }
    })
    // .get('/', () => 'Vext WebSocket Server (Elysia) Running')
    .listen(PORT);

if (app.server) {
    setWebSocketServer(app.server);
    console.log(`🦊 WebSocket Server running at ${app.server.hostname}:${app.server.port}`);
}

// Global Types
declare global {
    interface WebSocketData {
        userId?: string;
        username?: string;
    }
}

