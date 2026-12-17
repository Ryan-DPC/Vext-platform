import { afterEach, describe, expect, test } from 'bun:test';
import { handleChatMessage } from './chat';
import { handleGroupMessage, handleGroupDisconnect } from './groups';
import { handleLobbyMessage } from './lobby';
import { stickArenaManager } from '../features/stick-arena/stick-arena.socket';
import { setWebSocketServer } from '../services/websocket.service';
import { isWithinRelayLimit } from '../utils/wsValidation';

const FRIEND_ID = '000000000000000000000002';
const GROUP_ID = '0000000000000000000000e1';

type FakeSocket = {
    id: string;
    data: Record<string, unknown>;
    sent: any[];
    published: Array<{ topic: string; message: any }>;
    send: (msg: string) => void;
    publish: (topic: string, msg: string) => void;
    subscribe: (topic: string) => void;
    unsubscribe: (topic: string) => void;
};

function fakeSocket(id: string, data: Record<string, unknown> = {}): FakeSocket {
    const ws: FakeSocket = {
        id,
        data,
        sent: [],
        published: [],
        send: (msg) => ws.sent.push(JSON.parse(msg)),
        publish: (topic, msg) => ws.published.push({ topic, message: JSON.parse(msg) }),
        subscribe: () => {},
        unsubscribe: () => {}
    };
    return ws;
}

function fakeServer() {
    const published: Array<{ topic: string; message: any }> = [];
    setWebSocketServer({ publish: (topic: string, msg: string) => published.push({ topic, message: JSON.parse(msg) }) });
    return published;
}

afterEach(() => setWebSocketServer(null));

describe('chat events', () => {
    test('chat:send rejects operator objects, bad ids and blank or oversized content without touching the database', async () => {
        const payloads = [
            undefined,
            { toUserId: { $ne: null }, content: 'hi' },
            { toUserId: 'abc', content: 'hi' },
            { toUserId: FRIEND_ID, content: '   ' },
            { toUserId: FRIEND_ID, content: 'x'.repeat(2001) },
            { toUserId: FRIEND_ID, content: { $gt: '' } }
        ];
        for (const payload of payloads) {
            const ws = fakeSocket('a', { userId: 'u1', username: 'u1' });
            await handleChatMessage(ws, 'chat:send', payload);
            expect(ws.sent).toEqual([{ type: 'error', data: { message: 'Message invalide' } }]);
        }
    });

    test('chat:global accepts a string or { content } from an admin and rejects other shapes', async () => {
        const published = fakeServer();
        const admin = fakeSocket('a', { userId: 'admin', username: 'admin', isAdmin: true });

        await handleChatMessage(admin, 'chat:global', 'hello');
        await handleChatMessage(admin, 'chat:global', { content: 'world' });
        expect(published.map((p) => p.message.data.content)).toEqual(['hello', 'world']);

        await handleChatMessage(admin, 'chat:global', { content: { $where: '1' } });
        await handleChatMessage(admin, 'chat:global', undefined);
        expect(published).toHaveLength(2);
        expect(admin.sent.map((m) => m.data.code)).toEqual(['ERR_VALIDATION', 'ERR_VALIDATION']);
    });
});

describe('lobby events', () => {
    test('joinGame rejects a code that is not a bounded string', async () => {
        for (const payload of [undefined, { code: 'ABC' }, 'x'.repeat(65)]) {
            const ws = fakeSocket('a', { username: 'u1' });
            await handleLobbyMessage(ws, 'joinGame', payload);
            expect(ws.sent[0]?.data?.code).toBe('ERR_VALIDATION');
        }
    });

    test('lobby:invite delivers to the friend named by the desktop client', async () => {
        const published = fakeServer();
        const ws = fakeSocket('a', { userId: 'u1', username: 'u1' });
        await handleLobbyMessage(ws, 'lobby:invite', { friendId: FRIEND_ID, lobbyId: 'ABC123' });
        expect(published).toHaveLength(1);
        expect(published[0].topic).toBe(`user:${FRIEND_ID}`);
        expect(published[0].message.data.lobbyId).toBe('ABC123');
    });

    test('lobby:invite rejects a missing recipient or a non-ObjectId one', async () => {
        const published = fakeServer();
        for (const payload of [undefined, { lobbyId: 'ABC123' }, { userId: 'all', lobbyId: 'ABC123' }]) {
            const ws = fakeSocket('a', { userId: 'u1' });
            await handleLobbyMessage(ws, 'lobby:invite', payload);
            expect(ws.sent[0]?.data?.code).toBe('ERR_VALIDATION');
        }
        expect(published).toHaveLength(0);
    });
});

describe('stick-arena events', () => {
    function startMatch() {
        const a = fakeSocket('ws-a', { userId: 'player-a' });
        const b = fakeSocket('ws-b', { userId: 'player-b' });
        stickArenaManager.handleMessage(a, 'stick-arena:findMatch', {});
        stickArenaManager.handleMessage(b, 'stick-arena:findMatch', {});
        return { a, b };
    }

    test('relays well-formed events to the room', () => {
        const { a, b } = startMatch();
        try {
            stickArenaManager.handleMessage(a, 'stick-arena:playerUpdate', { playerId: 1, state: { x: 1, y: 2 } });
            stickArenaManager.handleMessage(a, 'stick-arena:chat', { message: 'gg' });
            expect(a.published.map((p) => p.message)).toEqual([
                { type: 'stick-arena:opponentMoved', data: { x: 1, y: 2, playerId: 1 } },
                { type: 'stick-arena:chat', data: { senderId: 'player-a', message: 'gg' } }
            ]);
        } finally {
            stickArenaManager.handleDisconnect(a);
            stickArenaManager.handleDisconnect(b);
        }
    });

    test('drops malformed or oversized events instead of relaying or throwing', () => {
        const { a, b } = startMatch();
        try {
            stickArenaManager.handleMessage(a, 'stick-arena:playerUpdate', undefined);
            stickArenaManager.handleMessage(a, 'stick-arena:shoot', { projectile: 'boom' });
            stickArenaManager.handleMessage(a, 'stick-arena:chat', { message: 'x'.repeat(201) });
            stickArenaManager.handleMessage(a, 'stick-arena:melee', { blob: 'x'.repeat(9000) });
            stickArenaManager.handleMessage(a, 'stick-arena:roundEnd', { winnerId: 'player-a' });
            expect(a.published).toHaveLength(0);
            expect(a.sent.filter((m) => m.type === 'error')).toHaveLength(5);
        } finally {
            stickArenaManager.handleDisconnect(a);
            stickArenaManager.handleDisconnect(b);
        }
    });

    test('roundEnd still accepts a draw', () => {
        const { a, b } = startMatch();
        try {
            stickArenaManager.handleMessage(a, 'stick-arena:roundEnd', { winnerId: 0 });
            expect(a.sent.at(-1)).toEqual({
                type: 'stick-arena:roundEnd',
                data: { winnerId: 0, scores: { player1: 0, player2: 0 } }
            });
        } finally {
            stickArenaManager.handleDisconnect(a);
            stickArenaManager.handleDisconnect(b);
        }
    });
});

describe('isWithinRelayLimit', () => {
    test('rejects values that cannot be serialized', () => {
        const cyclic: any = {};
        cyclic.self = cyclic;
        expect(isWithinRelayLimit(cyclic)).toBe(false);
        expect(isWithinRelayLimit(undefined)).toBe(false);
        expect(isWithinRelayLimit({ ok: true })).toBe(true);
    });
});

describe('typing and group events', () => {
    test('chat:typing and chat:stop-typing validate recipient, ignore self, and publish to user topic', async () => {
        const published = fakeServer();
        const ws = fakeSocket('a', { userId: '000000000000000000000001', username: 'Alice#0001' });

        await handleChatMessage(ws, 'chat:typing', { toUserId: 'bad-id' });
        expect(ws.sent[0]?.data?.code).toBe('ERR_VALIDATION');

        await handleChatMessage(ws, 'chat:typing', { toUserId: '000000000000000000000001' });
        expect(published).toHaveLength(0);

        await handleChatMessage(ws, 'chat:typing', { toUserId: FRIEND_ID });
        await handleChatMessage(ws, 'chat:stop-typing', { toUserId: FRIEND_ID });
        expect(published).toEqual([
            {
                topic: `user:${FRIEND_ID}`,
                message: {
                    type: 'chat:typing',
                    data: { fromUserId: '000000000000000000000001', fromUsername: 'Alice#0001' }
                }
            },
            {
                topic: `user:${FRIEND_ID}`,
                message: {
                    type: 'chat:stop-typing',
                    data: { fromUserId: '000000000000000000000001', fromUsername: 'Alice#0001' }
                }
            }
        ]);
    });

    test('group:join, group:send-message, and group:leave reject malformed payloads', async () => {
        const ws = fakeSocket('a', { userId: '000000000000000000000001', username: 'Alice#0001' });

        await handleGroupMessage(ws, 'group:join', { groupId: 'bad' });
        await handleGroupMessage(ws, 'group:send-message', { groupId: GROUP_ID, content: '   ' });
        await handleGroupMessage(ws, 'group:send-message', { groupId: 'bad', content: 'hi' });
        await handleGroupMessage(ws, 'group:leave', { groupId: { $ne: null } });

        expect(ws.sent.map((m) => m.data?.code)).toEqual([
            'ERR_VALIDATION',
            'ERR_VALIDATION',
            'ERR_VALIDATION',
            'ERR_VALIDATION'
        ]);
    });

    test('group:typing requires valid groupId and joinedGroups membership, and clears on leave/disconnect', async () => {
        const ws = fakeSocket('a', {
            userId: '000000000000000000000001',
            username: 'Alice#0001',
            joinedGroups: new Set<string>()
        });

        await handleGroupMessage(ws, 'group:typing', { groupId: 'not-an-id' });
        expect(ws.sent[0]?.data?.code).toBe('ERR_VALIDATION');

        // Not in joinedGroups yet -> ignored silently
        await handleGroupMessage(ws, 'group:typing', { groupId: GROUP_ID });
        expect(ws.published).toHaveLength(0);

        // Joined -> broadcasts via ws.publish (excludes self)
        (ws.data.joinedGroups as Set<string>).add(GROUP_ID);
        await handleGroupMessage(ws, 'group:typing', { groupId: GROUP_ID });
        await handleGroupMessage(ws, 'group:stop-typing', { groupId: GROUP_ID });

        expect(ws.published).toEqual([
            {
                topic: `group:${GROUP_ID}`,
                message: {
                    type: 'group:typing',
                    data: { groupId: GROUP_ID, userId: '000000000000000000000001', username: 'Alice#0001' }
                }
            },
            {
                topic: `group:${GROUP_ID}`,
                message: {
                    type: 'group:stop-typing',
                    data: { groupId: GROUP_ID, userId: '000000000000000000000001', username: 'Alice#0001' }
                }
            }
        ]);

        // Disconnect clears remaining joinedGroups and emits group:stop-typing
        ws.published.length = 0;
        handleGroupDisconnect(ws);
        expect(ws.published).toEqual([
            {
                topic: `group:${GROUP_ID}`,
                message: {
                    type: 'group:stop-typing',
                    data: { groupId: GROUP_ID, userId: '000000000000000000000001', username: 'Alice#0001' }
                }
            }
        ]);
        expect((ws.data.joinedGroups as Set<string>).size).toBe(0);
    });
});
