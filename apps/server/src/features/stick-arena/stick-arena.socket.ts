import type { TSchema } from 'elysia';
import { WebSocketService } from '../../services/websocket.service';
import { isValidPayload, isWithinRelayLimit, sendInvalidPayload, WsSchemas } from '../../utils/wsValidation';

// Basic logger shim
const logger = {
    info: (msg: string) => console.log(msg),
    debug: (msg: string) => console.log(msg),
    error: (msg: string) => console.error(msg)
};

interface RelayEvent {
    schema: TSchema;
    outType: string;
    toData: (ws: any, payload: any) => unknown;
}

// Events forwarded to the opponent, with the schema each payload must match.
const RELAY_EVENTS: Record<string, RelayEvent> = {
    'stick-arena:playerUpdate': {
        schema: WsSchemas.arenaPlayerUpdate,
        outType: 'stick-arena:opponentMoved',
        toData: (_ws, payload) => ({ ...payload.state, playerId: payload.playerId })
    },
    'stick-arena:shoot': {
        schema: WsSchemas.arenaShoot,
        outType: 'stick-arena:projectileCreated',
        toData: (_ws, payload) => payload.projectile
    },
    'stick-arena:melee': {
        schema: WsSchemas.arenaEvent,
        outType: 'stick-arena:playerMelee',
        toData: (_ws, payload) => payload
    },
    'stick-arena:playerDamaged': {
        schema: WsSchemas.arenaEvent,
        outType: 'stick-arena:playerDamaged',
        toData: (_ws, payload) => payload
    },
    'stick-arena:powerupSpawned': {
        schema: WsSchemas.arenaPowerupSpawned,
        outType: 'stick-arena:powerupSpawned',
        toData: (_ws, payload) => payload.powerup
    },
    'stick-arena:powerupCollected': {
        schema: WsSchemas.arenaEvent,
        outType: 'stick-arena:powerupCollected',
        toData: (_ws, payload) => payload
    },
    'stick-arena:chat': {
        schema: WsSchemas.arenaChat,
        outType: 'stick-arena:chat',
        toData: (ws, payload) => ({ senderId: ws.data.userId || 'Anonymous', message: payload.message })
    }
};

class GameRoom {
    id: string;
    player1: { socket: any; id: string; score: number };
    player2: { socket: any; id: string; score: number };
    createdAt: number;

    constructor(player1Socket: any, player2Socket: any, player1Id: string, player2Id: string) {
        this.id = `room_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        this.player1 = {
            socket: player1Socket,
            id: player1Id,
            score: 0
        };
        this.player2 = {
            socket: player2Socket,
            id: player2Id,
            score: 0
        };
        this.createdAt = Date.now();
        logger.info(`[Stick Arena] Room created: ${this.id} (${player1Id} vs ${player2Id})`);
    }

    getOpponent(socket: any) {
        return this.player1.socket === socket ? this.player2 : this.player1;
    }
}

class StickArenaManager {
    private rooms: Map<string, GameRoom> = new Map();
    private waitingPlayers: Map<string, any> = new Map();

    handleMessage(ws: any, type: string, payload: any) {
        // Specific handlers
        if (type === 'stick-arena:join') {
            const userId = ws.data?.userId || ws.id;
            ws.data.userId = userId;
            logger.info(`[Stick Arena] Player joined: ${userId}`);
            ws.send(JSON.stringify({ type: 'stick-arena:joined', data: { userId } }));
            return;
        }

        if (type === 'stick-arena:findMatch') {
            this.handleFindMatch(ws, payload);
            return;
        }

        if (type === 'stick-arena:leaveMatch') {
            this.handlePlayerLeave(ws);
            return;
        }

        if (type === 'stick-arena:roundEnd') {
            if (!isValidPayload(WsSchemas.arenaRoundEnd, payload)) {
                sendInvalidPayload(ws, type);
                return;
            }
            this.handleRoundEnd(ws, payload);
            return;
        }

        const relay = RELAY_EVENTS[type];
        if (!relay) {
            return;
        }

        // Relayed payloads go to the opponent as-is, so their shape and size are bounded first.
        if (!isValidPayload(relay.schema, payload) || !isWithinRelayLimit(payload)) {
            sendInvalidPayload(ws, type);
            return;
        }

        const room = this.findRoomBySocket(ws);
        if (room) {
            ws.publish(room.id, JSON.stringify({ type: relay.outType, data: relay.toData(ws, payload) }));
        }
    }

    handleFindMatch(ws: any, _payload: any) {
        const userId = ws.data?.userId || ws.id;

        if (this.waitingPlayers.has(userId)) return;

        const waitingEntries = Array.from(this.waitingPlayers.entries());

        // Ensure we don't match with self if same user connects twice (though socket diff)
        const validOpponentEntry = waitingEntries.find(([oppId, _]) => oppId !== userId);

        if (!validOpponentEntry) {
            this.waitingPlayers.set(userId, ws);
            ws.send(JSON.stringify({ type: 'stick-arena:waiting', data: { message: 'Waiting for opponent...' } }));
        } else {
            const [opponentId, opponentSocket] = validOpponentEntry;
            this.waitingPlayers.delete(opponentId);

            const room = new GameRoom(opponentSocket, ws, opponentId, userId);
            this.rooms.set(room.id, room);

            // Join Room (Subscribe)
            opponentSocket.subscribe(room.id);
            ws.subscribe(room.id);

            // Notify P1 (Opponent)
            opponentSocket.send(JSON.stringify({
                type: 'stick-arena:matchFound',
                data: {
                    roomId: room.id,
                    playerId: 1, // Host/P1
                    opponentId: userId,
                    opponentSocket: ws.id
                }
            }));

            // Notify P2 (Current User)
            ws.send(JSON.stringify({
                type: 'stick-arena:matchFound',
                data: {
                    roomId: room.id,
                    playerId: 2, // Client/P2
                    opponentId: opponentId,
                    opponentSocket: opponentSocket.id
                }
            }));
        }
    }

    handleRoundEnd(ws: any, data: { winnerId: number | null }) {
        const room = this.findRoomBySocket(ws);
        if (room) {
            if (data.winnerId === 1) room.player1.score++;
            else if (data.winnerId === 2) room.player2.score++;

            // Broadcast result using server publish to ensure both get it (including sender)
            // ws.publish sends to others. ws.send sends to self.
            // Or use WebSocketService.publish(room.id, ...) if wired up to global server.

            const payload = JSON.stringify({
                type: 'stick-arena:roundEnd',
                data: {
                    winnerId: data.winnerId,
                    scores: {
                        player1: room.player1.score,
                        player2: room.player2.score
                    }
                }
            });

            ws.publish(room.id, payload); // To opponent
            ws.send(payload); // To self
        }
    }

    handlePlayerLeave(ws: any) {
        const userId = ws.data.userId || ws.id;
        this.waitingPlayers.delete(userId);

        const room = this.findRoomBySocket(ws);
        if (room) {
            const opponent = room.getOpponent(ws);
            opponent.socket.send(JSON.stringify({ type: 'stick-arena:opponentDisconnected', data: { message: 'Opponent disconnected' } }));

            ws.unsubscribe(room.id);
            opponent.socket.unsubscribe(room.id);
            this.rooms.delete(room.id);
            logger.info(`[Stick Arena] Room closed: ${room.id}`);
        }
    }

    findRoomBySocket(socket: any) {
        for (const room of this.rooms.values()) {
            if (room.player1.socket === socket || room.player2.socket === socket) return room;
        }
        return null;
    }

    handleDisconnect(ws: any) {
        this.handlePlayerLeave(ws);
    }
}

export const stickArenaManager = new StickArenaManager();

export const handleStickArenaMessage = (ws: any, type: string, payload: any) => {
    stickArenaManager.handleMessage(ws, type, payload);
};

export const handleStickArenaDisconnect = (ws: any) => {
    stickArenaManager.handleDisconnect(ws);
};
