import { randomBytes } from 'crypto';
import { allowShared, clientIp } from '../../utils/rateLimit';

import { Elysia, t } from 'elysia';
import { authPlugin } from '../../utils/auth';
import { GamesService, type GameSearchFilters } from './games.service';
import { errorResponse } from '../../utils/error';
import { logger } from '../../utils/logger';
import { StatsService } from '../stats/stats.service';
import {
    checkServerKey, issueJoinTicket, redeemJoinTicket, JOIN_TICKET_PATTERN, JOIN_TICKETS_PER_USER_PER_MINUTE
} from './breachline-tickets';
import { announceServer, listServers, SERVER_ADDRESS_PATTERN } from './breachline-servers';
import { BoundedString, GameIdentifier, LIMITS, ObjectIdString, OptionalHttpUrl } from '../../utils/validation';

/** Values are parsed by `parseGameFilters`, which ignores the empty ones sent by the search form. */
const gameFiltersQuery = t.Object({
    q: t.Optional(t.String({ maxLength: LIMITS.searchText })),
    search: t.Optional(t.String({ maxLength: LIMITS.searchText })),
    genre: t.Optional(t.String({ maxLength: 64 })),
    minPrice: t.Optional(t.String({ maxLength: 16 })),
    maxPrice: t.Optional(t.String({ maxLength: 16 })),
    minRating: t.Optional(t.String({ maxLength: 16 })),
    sort: t.Optional(t.String({ maxLength: 32 }))
});

const gameParams = t.Object({ id: GameIdentifier() });
const VersionText = () => t.Optional(t.String({ maxLength: 64 }));

function parseGameFilters(query: Record<string, string | undefined>): GameSearchFilters {
    const minPrice = query.minPrice !== undefined && query.minPrice !== '' ? Number(query.minPrice) : undefined;
    const maxPrice = query.maxPrice !== undefined && query.maxPrice !== '' ? Number(query.maxPrice) : undefined;
    const minRating = query.minRating !== undefined && query.minRating !== '' ? Number(query.minRating) : undefined;
    const sort = query.sort as GameSearchFilters['sort'] | undefined;

    return {
        q: query.q || query.search || undefined,
        genre: query.genre || undefined,
        minPrice,
        maxPrice,
        minRating,
        sort
    };
}

export const gamesRoutes = new Elysia({ prefix: '/api/games' })
    .use(authPlugin)
    .get('/all', async ({ query }) => {
        const filters = parseGameFilters(query);
        const hasFilters = Object.values(filters).some((v) => v !== undefined);
        return hasFilters
            ? await GamesService.searchGames(filters)
            : await GamesService.getAllGames();
    }, { query: gameFiltersQuery })
    .get('/search', async ({ query }) => {
        const filters = parseGameFilters(query);
        return await GamesService.searchGames(filters);
    }, { query: gameFiltersQuery })
    .get('/:id', async ({ params: { id }, set }) => {
        try {
            const game = await GamesService.getGameByName(id);
            if (!game) {
                set.status = 404;
                return errorResponse('ERR_NOT_FOUND', 'Game not found');
            }
            return game;
        } catch (err: any) {
            set.status = 404;
            return errorResponse('ERR_NOT_FOUND', err.message);
        }
    }, { params: gameParams })
    .get('/details/:id', async ({ params: { id }, user, set }) => {
        try {
            const userId = user ? (user as any).id : null;
            return await GamesService.getGameDetails(id, userId);
        } catch (err: any) {
            set.status = 404;
            return errorResponse('ERR_NOT_FOUND', err.message);
        }
    }, { params: gameParams })
    .get('/:id/manifest', async ({ params: { id }, set }) => {
        try {
            return await GamesService.getManifest(id);
        } catch (err: any) {
            set.status = 404;
            return errorResponse('ERR_NOT_FOUND', err.message);
        }
    }, { params: gameParams })
    .get('/:id/manifest-url', async ({ params: { id }, set }) => {
        try {
            const url = await GamesService.getManifestUrl(id);
            return { url };
        } catch (err: any) {
            set.status = 404;
            return errorResponse('ERR_NOT_FOUND', err.message);
        }
    }, { params: gameParams })
    .post('/add', async ({ body, user, set }) => {
        if (!user) {
            set.status = 401;
            return errorResponse('ERR_UNAUTHORIZED', 'Unauthorized');
        }
        if (!(user as any).isAdmin) {
            set.status = 403;
            return errorResponse('ERR_FORBIDDEN', 'Admin access required');
        }
        try {
            const gameId = await GamesService.addGame(body);
            set.status = 201;
            return { message: 'Game added successfully.', id: gameId };
        } catch (err: any) {
            set.status = 500;
            return errorResponse('ERR_INTERNAL', 'Error adding game.');
        }
    }, {
        body: t.Object({
            game_name: BoundedString(LIMITS.gameName),
            // Same characters as the hosted build directories (see game-files.routes.ts).
            folder_name: t.String({ pattern: '^[A-Za-z0-9_-]{1,64}$' }),
            description: t.Optional(t.String({ maxLength: LIMITS.description })),
            genre: t.Optional(t.String({ maxLength: 64 })),
            developer: t.Optional(t.String({ maxLength: LIMITS.gameName })),
            price: t.Optional(t.Number({ minimum: 0, maximum: LIMITS.askingPrice })),
            github_url: OptionalHttpUrl(),
            image_url: t.Optional(t.String({ maxLength: LIMITS.url })),
            status: t.Optional(t.String({ maxLength: 32 }))
        })
    })
    .post('/update', async ({ body, user, set }) => {
        if (!user) {
            set.status = 401;
            return errorResponse('ERR_UNAUTHORIZED', 'Unauthorized');
        }
        // Modifier l'URL de téléchargement d'un jeu = faire exécuter du code aux joueurs : admin uniquement
        if (!(user as any).isAdmin) {
            set.status = 403;
            return errorResponse('ERR_FORBIDDEN', 'Admin access required');
        }
        const { gameId, version, manifestUrl, zipUrl, downloadUrl, latestVersion } = body;
        const finalVersion = version || latestVersion;
        const finalZipUrl = zipUrl || downloadUrl;

        if (!gameId || !finalVersion) {
            set.status = 400;
            return errorResponse('ERR_BAD_REQUEST', 'Missing required fields: gameId, version');
        }

        try {
            await GamesService.updateGameVersion(gameId, finalVersion, manifestUrl || '', finalZipUrl || '');
            return { success: true };
        } catch (err: any) {
            set.status = 500;
            return errorResponse('ERR_INTERNAL', err.message);
        }
    }, {
        body: t.Object({
            gameId: GameIdentifier(),
            version: VersionText(),
            latestVersion: VersionText(),
            manifestUrl: OptionalHttpUrl(),
            zipUrl: OptionalHttpUrl(),
            downloadUrl: OptionalHttpUrl()
        })
    })
    .post('/breachline/join-ticket', async ({ body, user, set }) => {
        if (!user) {
            set.status = 401;
            return errorResponse('ERR_UNAUTHORIZED', 'Unauthorized');
        }
        if (!(await allowShared(`breachline-ticket:${user.id}`, JOIN_TICKETS_PER_USER_PER_MINUTE, 60_000))) {
            set.status = 429;
            return errorResponse('ERR_RATE_LIMIT', 'Trop de connexions. Réessayez dans une minute.');
        }
        const ticket = await issueJoinTicket({ userId: user.id, username: user.username, server: body.server });
        return { success: true, ticket };
    }, {
        body: t.Object({ server: BoundedString(64) })
    })
    // Called by dedicated servers only: a user token never opens this route.
    .post('/breachline/join-ticket/redeem', async ({ body, headers, set }) => {
        const refusal = refuseGameServer(headers, set);
        if (refusal) return refusal;
        const owner = await redeemJoinTicket(body.ticket);
        if (!owner) {
            set.status = 404;
            return errorResponse('ERR_NOT_FOUND', 'Unknown or expired ticket');
        }
        return { success: true, ...owner };
    }, {
        body: t.Object({ ticket: t.String({ pattern: JOIN_TICKET_PATTERN }) })
    })
    // Called by dedicated servers only, every few seconds while they run.
    .post('/breachline/servers', ({ body, headers, set }) => {
        const refusal = refuseGameServer(headers, set);
        if (refusal) return refusal;
        if (!announceServer(body)) {
            set.status = 503;
            return errorResponse('ERR_INTERNAL', 'Too many servers');
        }
        return { success: true };
    }, {
        body: t.Object({
            address: t.String({ pattern: SERVER_ADDRESS_PATTERN, maxLength: 64 }), // same limit as on join tickets
            players: t.Integer({ minimum: 0, maximum: 100 }),
            maxPlayers: t.Integer({ minimum: 1, maximum: 100 }),
            inMatch: t.Boolean(),
            protocolVersion: t.Integer({ minimum: 0, maximum: 65535 })
        })
    })
    // Public: the game shows whether the official server is up before asking the player to sign in.
    .get('/breachline/servers', async ({ headers, set }) => {
        if (!(await allowShared(`breachline-servers:${clientIp(headers)}`, BREACHLINE_SERVER_LISTS_PER_IP_PER_MINUTE, 60_000))) {
            set.status = 429;
            return errorResponse('ERR_RATE_LIMIT', 'Trop de demandes. Réessayez dans une minute.');
        }
        return { success: true, servers: listServers() };
    })
    // Called by dedicated servers only, once per finished match; repeating a report is harmless.
    .post('/breachline/match-results', async ({ body, headers, set }) => {
        const refusal = refuseGameServer(headers, set);
        if (refusal) return refusal;
        if (new Set(body.players.map((p) => p.userId.toLowerCase())).size !== body.players.length) {
            set.status = 400;
            return errorResponse('ERR_BAD_REQUEST', 'A player appears twice');
        }
        try {
            return await StatsService.recordServerMatch({ gameKey: 'breachline-overclock', ...body });
        } catch (err: any) {
            logger.error(`Breachline match ${body.matchId} not recorded: ${err?.message ?? err}`);
            set.status = 500;
            return errorResponse('ERR_INTERNAL', 'Could not record the match');
        }
    }, {
        body: t.Object({
            matchId: t.String({ pattern: '^[a-f0-9]{32}$' }),
            team0Score: t.Integer({ minimum: 0, maximum: 1000 }),
            team1Score: t.Integer({ minimum: 0, maximum: 1000 }),
            players: t.Array(t.Object({
                userId: ObjectIdString(),
                team: t.Union([t.Literal(0), t.Literal(1)])
            }), { minItems: 1, maxItems: 100 }) // players may come and go during a match
        })
    })
    .post('/breachline/rooms', async ({ body, headers, set }) => {
        const now = Date.now();
        for (const [k, v] of breachlineRooms.entries()) {
            if (now - v.createdAt > BREACHLINE_ROOM_TTL_MS) breachlineRooms.delete(k);
        }

        const hostIp = clientIp(headers);
        if (!(await allowShared(`breachline-room:${hostIp}`, BREACHLINE_ROOMS_PER_IP_PER_HOUR, 60 * 60_000))) {
            set.status = 429;
            return errorResponse('ERR_RATE_LIMIT', 'Trop de salons créés. Réessayez plus tard.');
        }
        if (breachlineRooms.size >= BREACHLINE_MAX_ROOMS) {
            set.status = 503;
            return errorResponse('ERR_INTERNAL', 'Trop de salons ouverts. Réessayez dans quelques minutes.');
        }

        // The host is always the caller: a room can never point players to a third-party address.
        const port = body?.port ?? BREACHLINE_DEFAULT_PORT;
        let code = '';
        do {
            code = generateRoomCode();
        } while (breachlineRooms.has(code));

        breachlineRooms.set(code, { code, hostIp, port, createdAt: now });
        return { success: true, code, hostIp, port };
    }, {
        body: t.Optional(t.Object({
            port: t.Optional(t.Integer({ minimum: 1024, maximum: 65535 }))
        }))
    })
    .get('/breachline/rooms/:code', async ({ params: { code }, headers, set }) => {
        // A room code reveals the host's IP address: slow down code guessing.
        if (!(await allowShared(`breachline-room-lookup:${clientIp(headers)}`, BREACHLINE_LOOKUPS_PER_IP_PER_MINUTE, 60_000))) {
            set.status = 429;
            return errorResponse('ERR_RATE_LIMIT', 'Trop de recherches de salon. Réessayez dans une minute.');
        }
        const clean = code.trim().toUpperCase();
        const room = breachlineRooms.get(clean);
        if (!room || Date.now() - room.createdAt > BREACHLINE_ROOM_TTL_MS) {
            breachlineRooms.delete(clean);
            set.status = 404;
            return errorResponse('ERR_NOT_FOUND', 'Salon introuvable ou expiré');
        }
        return { success: true, code: room.code, hostIp: room.hostIp, port: room.port };
    }, {
        params: t.Object({ code: BoundedString(32) })
    });

/** Answers a request that does not carry the key of the dedicated servers; undefined when it does. */
function refuseGameServer(headers: Record<string, string | undefined>, set: { status?: number | string }) {
    const allowed = checkServerKey(headers['x-breachline-server-key']);
    if (allowed) return undefined;
    set.status = allowed === null ? 503 : 401;
    return allowed === null
        ? errorResponse('ERR_INTERNAL', 'Dedicated servers are not configured')
        : errorResponse('ERR_UNAUTHORIZED', 'Unauthorized');
}

const BREACHLINE_ROOM_TTL_MS = 30 * 60 * 1000;
const BREACHLINE_MAX_ROOMS = 5_000;
const BREACHLINE_ROOMS_PER_IP_PER_HOUR = 30;
const BREACHLINE_LOOKUPS_PER_IP_PER_MINUTE = 30;
const BREACHLINE_SERVER_LISTS_PER_IP_PER_MINUTE = 60;
const BREACHLINE_DEFAULT_PORT = 7777;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(): string {
    const bytes = randomBytes(6);
    let code = '';
    for (const byte of bytes) code += ROOM_CODE_ALPHABET[byte % ROOM_CODE_ALPHABET.length];
    return code;
}
const breachlineRooms = new Map<string, { code: string; hostIp: string; port: number; createdAt: number }>();

