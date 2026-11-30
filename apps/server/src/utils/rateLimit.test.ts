import { beforeEach, describe, expect, test } from 'bun:test';
import { allowWsEvent, resetWsRateLimits } from './rateLimit';
import { checkWsRateLimit, handleWsMessage } from '../socket.handlers';

describe('WebSocket rate limiter', () => {
    beforeEach(() => {
        resetWsRateLimits();
    });

    test('allowWsEvent autorise jusqu’à la limite puis bloque', () => {
        const t0 = 1_000_000;
        expect(allowWsEvent('k', 2, 5000, t0)).toBe(true);
        expect(allowWsEvent('k', 2, 5000, t0 + 100)).toBe(true);
        expect(allowWsEvent('k', 2, 5000, t0 + 200)).toBe(false);
        expect(allowWsEvent('k', 2, 5000, t0 + 5001)).toBe(true);
    });

    test('checkWsRateLimit limite chat:global à 5 messages / 10s par utilisateur', () => {
        const ws = { id: 'sock-1', data: { userId: 'user-1' } };
        for (let i = 0; i < 5; i++) {
            expect(checkWsRateLimit(ws, 'chat:global')).toBe(true);
        }
        expect(checkWsRateLimit(ws, 'chat:global')).toBe(false);
    });

    test('handleWsMessage renvoie ERR_RATE_LIMIT quand la limite est dépassée', async () => {
        const sent: string[] = [];
        const ws = {
            id: 'sock-2',
            data: { userId: 'user-2' },
            send: (msg: string) => sent.push(msg)
        };

        for (let i = 0; i < 5; i++) {
            await handleWsMessage(ws, JSON.stringify({ type: 'chat:global', data: {} }));
        }
        sent.length = 0;

        await handleWsMessage(ws, JSON.stringify({ type: 'chat:global', data: { message: 'spam' } }));
        expect(sent.length).toBe(1);
        expect(JSON.parse(sent[0]!)).toEqual({
            type: 'error',
            data: { code: 'ERR_RATE_LIMIT', message: 'Rate limit exceeded. Please slow down.' }
        });
    });
});
