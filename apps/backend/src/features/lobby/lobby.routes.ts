
import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { JWT_SECRET } from '../../config/jwt';
import { lobbyService } from './lobby.service';
import { BoundedString, LIMITS } from '../../utils/validation';

const LobbyId = () => BoundedString(LIMITS.lobbyId);
const SocketId = () => BoundedString(LIMITS.socketId);
const SessionToken = () => BoundedString(LIMITS.token);

export const lobbyRoutes = new Elysia({ prefix: '/api/lobby' })
    .use(jwt({
        name: 'jwt',
        secret: JWT_SECRET
    }))
    .derive(async ({ headers, jwt }) => {
        const auth = headers['authorization'];
        if (!auth || !auth.startsWith('Bearer ')) {
            return { user: null };
        }
        const token = auth.slice(7);
        const payload = await jwt.verify(token);
        return { user: payload };
    })
    // Lobby Management (Socket ID based usually, but here exposing via REST for initial actions or fallbacks)
    .onBeforeHandle(({ user, set, request }) => {
        // Les actions d'écriture sur les lobbies exigent un utilisateur connecté (lecture des joueurs restée publique)
        if (request.method === 'POST' && !user) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
    })
    .post('/create', ({ body }) => {
        const { socketId } = body;
        return { lobbyId: lobbyService.createLobby(socketId as string) };
    }, {
        // The desktop client also sends the game it is creating the lobby for.
        body: t.Object({
            socketId: t.Optional(SocketId()),
            gameId: t.Optional(BoundedString(LIMITS.gameKey)),
            gameName: t.Optional(BoundedString(LIMITS.gameName, 0))
        })
    })
    .post('/join', ({ body }) => {
        const { lobbyId, socketId } = body;
        const joined = lobbyService.joinLobby(lobbyId, socketId as string);
        return { success: joined };
    }, {
        body: t.Object({
            lobbyId: LobbyId(),
            socketId: t.Optional(SocketId())
        })
    })
    .post('/leave', ({ body }) => {
        const { socketId } = body;
        const lobbyId = lobbyService.leaveLobby(socketId as string);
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
    .post('/remove-player', ({ body }) => {
        const { socketId } = body;
        const lobbyId = lobbyService.removePlayer(socketId);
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
