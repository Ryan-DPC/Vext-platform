import { Elysia } from 'elysia';
import dotenv from 'dotenv';
dotenv.config(); // Load environment variables first

import { cors } from '@elysiajs/cors';
import { swagger } from '@elysiajs/swagger';
import { connectDB } from './config/db';
import { authRoutes } from './features/auth/auth.routes';
import { qrAuthRoutes } from './features/auth/qr-auth.routes';
import { usersRoutes } from './features/users/users.routes';
import { gamesRoutes } from './features/games/games.routes';
import { friendsRoutes } from './features/friends/friends.routes';
import { libraryRoutes } from './features/library/library.routes';
import { stickArenaRoutes } from './features/stick-arena/stick-arena.routes';
import { chatRoutes } from './features/chat/chat.routes';
import { itemsRoutes } from './features/items/items.routes';
import { financeRoutes } from './features/finance/finance.routes';
import { stripeWebhookRoutes } from './features/finance/stripe-webhook.routes';
import { lobbyRoutes } from './features/lobby/lobby.routes';
import { gameCategoriesRoutes } from './features/game-categories/game-categories.routes';
import { gameOwnershipRoutes } from './features/game-ownership/game-ownership.routes';
import { reviewsRoutes } from './features/reviews/reviews.routes';
import { statsRoutes } from './features/stats/stats.routes';
import { adminRoutes } from './features/admin/admin.routes';
import { groupsRoutes } from './features/groups/groups.routes';
import { steamRoutes } from './features/steam/steam.routes';
import { platformsRoutes } from './features/platforms/platforms.routes';
import { updatesRoutes } from './features/updates/updates.routes';
import { gameFilesRoutes } from './features/games/game-files.routes';
import { steamCatalogRoutes } from './features/steam-catalog/steam-catalog.routes';
import { artworkRoutes } from './features/artwork/artwork.routes';
import { presenceRoutes } from './features/presence/presence.routes';
import { notificationsRoutes } from './features/notifications/notifications.routes';
import { repairBrokenDefaultAvatars } from './features/users/defaultAvatar';
import { setWebSocketServer } from './services/websocket.service';
import { logger } from './utils/logger';
import { setSharedRateLimitStore } from './utils/rateLimit';
import { redisService } from './services/redis.service';
import { setJoinTicketStore } from './features/games/breachline-tickets';
import { elysiaErrorHandler, errorResponse, statusToErrorCode } from './utils/error';

// Connect Database
await connectDB();
setSharedRateLimitStore(redisService);
setJoinTicketStore(redisService);
void repairBrokenDefaultAvatars().catch((err) => logger.error(`Default avatar repair failed: ${err?.message ?? err}`));

// Start Redis Cleanup Job (runs daily at 3AM)
import './jobs/redis-cleanup.job';
import './jobs/steam-catalog.job';

import { staticPlugin } from '@elysiajs/static';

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
    .use(staticPlugin({
        assets: 'public',
        prefix: '/public'
    }))
    .use(cors({
        origin: ALLOWED_ORIGINS,
        credentials: true
    }));

if (process.env.NODE_ENV !== 'production') {
    app.use(swagger());
}

app
    .onRequest(({ store }) => {
        (store as any).startTime = performance.now();
    })
    .onError(elysiaErrorHandler)
    .onAfterHandle(({ request, response, set, store }) => {
        const start = (store as any).startTime;
        if (start) {
            const duration = performance.now() - start;
            const method = request.method;
            const url = new URL(request.url).pathname;
            const status = set.status || 200;

            const logMsg = `[${method}] ${url} - ${status} - ${duration.toFixed(2)}ms`;

            if (duration > 200) {
                logger.warn(`Slow Request: ${logMsg}`);
            } else {
                logger.http(logMsg);
            }
        }

        const statusCode = typeof set.status === 'number' ? set.status : 200;
        if (statusCode >= 400 && response && typeof response === 'object' && !Array.isArray(response)) {
            const payload = response as Record<string, any>;
            if (payload.success !== false || typeof payload.code !== 'string') {
                const msg = typeof payload.message === 'string'
                    ? payload.message
                    : (typeof payload.error === 'string' ? payload.error : 'Request failed');
                // Keep extra fields (e.g. requiresVerification, email) so clients can react to them.
                return { ...payload, ...errorResponse(statusToErrorCode(statusCode), msg) };
            }
        }
    })
    .get('/', () => ({
        success: true,
        message: 'VEXT Backend (Elysia + Native WS) is running',
        version: '1.0.0'
    }))
    .get('/health', () => ({
        status: 'ok',
        uptime: process.uptime()
    }))
    // HTTP Routes
    .use(authRoutes)
    .use(qrAuthRoutes)
    .use(usersRoutes)
    .use(gamesRoutes)
    .use(friendsRoutes)
    .use(libraryRoutes)
    .use(stickArenaRoutes)
    .use(chatRoutes)
    .use(itemsRoutes)
    .use(stripeWebhookRoutes)
    .use(financeRoutes)
    .use(lobbyRoutes)
    .use(gameCategoriesRoutes)
    .use(gameOwnershipRoutes)
    .use(reviewsRoutes)
    .use(statsRoutes)
    .use(adminRoutes)
    .use(groupsRoutes)
    .use(steamRoutes)
    .use(platformsRoutes)
    .use(updatesRoutes)
    .use(gameFilesRoutes)
    .use(steamCatalogRoutes)
    .use(artworkRoutes)
    .use(presenceRoutes)
    .use(notificationsRoutes)
    .listen(process.env.PORT || 3000);

// Initialize Global WebSocket Server Reference
if (app.server) {
    setWebSocketServer(app.server);
    logger.info(`🦊 VEXT Backend (REST) is running at ${app.server.hostname}:${app.server.port} (with Native WebSockets)`);
} else {
    logger.error('Failed to start Elysia server');
}
