import { handleUserMessage } from './handlers/user';
import { handleFriendsMessage } from './handlers/friends';
import { handleLobbyMessage, handleLobbyDisconnect } from './handlers/lobby';
import { handleChatMessage } from './handlers/chat';
import { handleStickArenaMessage, handleStickArenaDisconnect } from './features/stick-arena/stick-arena.socket';
import { handleGroupMessage, handleGroupDisconnect } from './handlers/groups';
import { allowWsEvent } from './utils/rateLimit';

const WS_RATE_WINDOW_MS = 10_000;
const WS_PING_LIMIT = 10;

export function checkWsRateLimit(ws: any, type: string): boolean {
    const actorId = ws?.data?.userId || ws?.id || 'anonymous';

    if (type === 'chat:global' || type === 'chat:broadcast') {
        return allowWsEvent(`ws:${actorId}:global_chat`, 5, WS_RATE_WINDOW_MS);
    }

    if (type.startsWith('stick-arena:')) {
        return allowWsEvent(`ws:${actorId}:stick_arena`, 300, WS_RATE_WINDOW_MS);
    }

    if (
        type === 'group:typing' ||
        type === 'group:stop-typing' ||
        type === 'chat:typing' ||
        type === 'chat:stop-typing'
    ) {
        return allowWsEvent(`ws:${actorId}:typing`, 30, WS_RATE_WINDOW_MS);
    }

    return allowWsEvent(`ws:${actorId}:general`, 30, WS_RATE_WINDOW_MS);
}

export const handleWsMessage = async (ws: any, message: any) => {
    let type: string;
    let payload: any;

    try {
        if (typeof message === 'string') {
            const parsed = JSON.parse(message);
            type = parsed.type;
            payload = parsed.data || parsed.payload; // Support both data and payload wrapping
            // Legacy frontend sometimes sends raw arguments, but mostly objects. 
            // If message is just "eventName", handled below?
            // Socket.IO sends [eventName, ...args]. We assumed custom protocol {type, data}.
            // If the legacy frontend uses Socket.IO client, it sends Socket.IO packets (42["event", ...]).
            // BUT, our task is to migrate the server to Elysia, implying the client ALSO changes or we assume usage of standard WS.
            // The prompt says "migrating WebSocket Logic". Usually implies moving away from Socket.IO entirely.
            // I will assume standard JSON: { type: "event", data: ... }
        } else {
            type = message.type;
            payload = message.data;
        }
    } catch (e) {
        console.error('Failed to parse message', message);
        return;
    }

    if (!type) {
        return;
    }

    // Application-level heartbeat: lets clients detect a dead connection (sleep, network change).
    // Pings have their own budget so they never eat into the one of real events.
    if (type === 'ping') {
        const actorId = ws?.data?.userId || ws?.id || 'anonymous';
        if (allowWsEvent(`ws:${actorId}:ping`, WS_PING_LIMIT, WS_RATE_WINDOW_MS)) {
            ws.send(JSON.stringify({ type: 'pong' }));
        }
        return;
    }

    if (!checkWsRateLimit(ws, type)) {
        const actorId = ws?.data?.userId || ws?.id || 'anonymous';
        console.warn(`⚠️ WS Rate limit exceeded for ${actorId} on event ${type}`);
        ws.send(JSON.stringify({
            type: 'error',
            data: { code: 'ERR_RATE_LIMIT', message: 'Rate limit exceeded. Please slow down.' }
        }));
        return;
    }

    console.log(`📡 Event received: ${type}`);

    try {
        if (type.startsWith('stick-arena:')) {
            handleStickArenaMessage(ws, type, payload);
            return;
        }

        if (type.startsWith('lobby:') || type === 'createGame' || type === 'joinGame' || type === 'leaveGame') {
            await handleLobbyMessage(ws, type, payload);
            return;
        }

        if (type.startsWith('chat:')) {
            await handleChatMessage(ws, type, payload);
            return;
        }

        if (type.startsWith('group:')) {
            await handleGroupMessage(ws, type, payload);
            return;
        }

        if (type.startsWith('transaction:')) {
            // Purchases go through the REST API (POST /api/library/purchase-used), which debits atomically.
            ws.send(JSON.stringify({ type: 'transaction:error', message: 'Mettez VEXT à jour pour acheter ce jeu.' }));
            return;
        }

        if (type.startsWith('status:') || type === 'user:status-update') {
            await handleFriendsMessage(ws, type, payload);
            return;
        }

        if (type === 'setName') {
            await handleUserMessage(ws, type, payload);
            return;
        }

    } catch (err) {
        console.error(`Error handling event ${type}:`, err);
        ws.send(JSON.stringify({ type: 'error', data: { message: 'Internal server error processing event' } }));
    }
};

export const handleWsDisconnect = async (ws: any) => {
    handleLobbyDisconnect(ws);
    handleStickArenaDisconnect(ws);
    handleGroupDisconnect(ws);
};
