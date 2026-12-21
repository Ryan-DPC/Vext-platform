import { describe, expect, test } from 'bun:test';
import { checkWsRateLimit, handleWsMessage } from './socket.handlers';

function fakeSocket(userId: string) {
    const sent: any[] = [];
    return {
        id: `socket-${userId}`,
        data: { userId },
        sent,
        send: (msg: string) => sent.push(JSON.parse(msg))
    };
}

describe('WebSocket heartbeat', () => {
    test('answers a ping with a pong', async () => {
        const ws = fakeSocket('heartbeat-user');
        await handleWsMessage(ws, JSON.stringify({ type: 'ping' }));
        expect(ws.sent).toEqual([{ type: 'pong' }]);
    });

    test('pings are capped silently and leave the general budget untouched', async () => {
        const ws = fakeSocket('heartbeat-rate-user');
        for (let i = 0; i < 40; i++) {
            await handleWsMessage(ws, JSON.stringify({ type: 'ping' }));
        }
        expect(ws.sent).toHaveLength(10);
        expect(ws.sent.every((m) => m.type === 'pong')).toBe(true);
        expect(checkWsRateLimit(ws, 'group:join')).toBe(true);
    });
});
