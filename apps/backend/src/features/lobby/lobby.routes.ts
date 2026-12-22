
import { Elysia, t } from 'elysia';
import { authPlugin } from '../../utils/auth';
import { lobbyService } from './lobby.service';
import { BoundedString, LIMITS } from '../../utils/validation';
import { allowShared } from '../../utils/rateLimit';

const LOBBY_CREATES_PER_USER_PER_HOUR = 30;

const LobbyId = () => BoundedString(LIMITS.lobbyId);
const SocketId = () => BoundedString(LIMITS.socketId);
const SessionToken = () => BoundedString(LIMITS.token);

export const lobbyRoutes = new Elysia({ prefix: '/api/lobby' })
    .use(authPlugin)
    // Lobby Management (Socket ID based usually, but here exposing via REST for initial actions or fallbacks)
    .onBeforeHandle(({ user, set, request }) => {
        // Les actions d'écriture sur les lobbies exigent un utilisateur connecté (lecture des joueurs restée publique)
        if (request.method === 'POST' && !user) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
    })
    .post('/create', async ({ body, user, set }) => {
        if (!(await allowShared(`lobby-create:${user!.id}`, LOBBY_CREATES_PER_USER_PER_HOUR, 60 * 60_000))) {
            set.status = 429;
            return { message: 'Too many lobbies created' };
        }
        const lobbyId = lobbyService.createLobby(body.socketId as string, user!.id);
        if (!lobbyId) {
            set.status = 429;
            return { message: 'Lobby limit reached' };
        }
        return { lobbyId };
    }, {
        // The desktop client also sends the game it is creating the lobby for.
        body: t.Object({
            socketId: t.Optional(SocketId()),
            gameId: t.Optional(BoundedString(LIMITS.gameKey)),
            gameName: t.Optional(BoundedString(LIMITS.gameName, 0))
        })
    })
    .post('/join', ({ body, user, set }) => {
        const { lobbyId, socketId } = body;
        const result = lobbyService.joinLobby(lobbyId, socketId as string, user!.id);
        if (result === 'full') {
            set.status = 409;
            return { success: false, reason: 'full' };
        }
        return { success: result === 'joined' };
    }, {
        body: t.Object({
            lobbyId: LobbyId(),
            socketId: t.Optional(SocketId())
        })
    })
    .post('/leave', ({ body, user }) => {
        const { socketId } = body;
        const lobbyId = lobbyService.leaveLobby(socketId as string, user!.id);
        return { success: !!lobbyId, lobbyId };
    }, {
        // The desktop client identifies the lobby it leaves rather than its socket.
        body: t.Object({
            socketId: t.Optional(SocketId()),
            lobbyId: t.Optional(LobbyId())
        })
    })
    .get('/:lobbyId/players', ({ params: { lobbyId } }) => {
        return lobbyService.getPlayers(lobbyId);
    }, {
        params: t.Object({ lobbyId: LobbyId() })
    })
    .post('/remove-player', ({ body, user }) => {
        const { socketId } = body;
        const lobbyId = lobbyService.removePlayer(socketId, user!.id);
        return { success: !!lobbyId, lobbyId };
    }, {
        body: t.Object({ socketId: SocketId() })
    })

    // Game Session Management (Protected)
    .group('/session', (app) => app
        .onBeforeHandle(({ user, set }) => {
            if (!user) {
                set.status = 401;
                return { message: 'Unauthorized' };
            }
        })
        .post('/create', async ({ body, user, set }) => {
            const { gameId, gameFolderName, ownershipToken } = body;
            try {
                return await lobbyService.createSession((user as any).id, gameId, gameFolderName, ownershipToken as string);
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: t.Object({
                gameId: BoundedString(LIMITS.gameKey),
                gameFolderName: BoundedString(LIMITS.gameKey),
                ownershipToken: t.Optional(BoundedString(LIMITS.token))
            })
        })
        .post('/heartbeat', async ({ body }) => {
            const { sessionToken } = body;
            const success = await lobbyService.updateHeartbeat(sessionToken);
            return { success };
        }, {
            body: t.Object({ sessionToken: SessionToken() })
        })
        .post('/end', async ({ body }) => {
            const { sessionToken } = body;
            const success = await lobbyService.endSession(sessionToken);
            return { success };
        }, {
            body: t.Object({ sessionToken: SessionToken() })
        })
        .get('/active', async ({ user }) => {
            return await lobbyService.getActiveSession((user as any).id);
        })
    );
