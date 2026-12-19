import { describe, expect, it } from 'vitest';
import { resolveSocketUrl } from './socketUrl';

describe('resolveSocketUrl', () => {
    it('appends /ws to the release WebSocket base URL', () => {
        expect(resolveSocketUrl({ VITE_WEBSOCKET_URL: 'wss://hoopslive.ch/vext' })).toBe('wss://hoopslive.ch/vext/ws');
    });

    it('keeps a WebSocket URL that already ends with /ws', () => {
        expect(resolveSocketUrl({ VITE_WEBSOCKET_URL: 'wss://hoopslive.ch/vext/ws/' })).toBe('wss://hoopslive.ch/vext/ws');
    });

    it('derives the endpoint from the API URL when no WebSocket URL is set', () => {
        expect(resolveSocketUrl({ VITE_API_URL: 'https://hoopslive.ch/vext' })).toBe('wss://hoopslive.ch/vext/ws');
        expect(resolveSocketUrl({ VITE_API_URL: 'http://localhost:3001' })).toBe('ws://localhost:3001/ws');
    });

    it('falls back to production for an empty or retired Render URL', () => {
        expect(resolveSocketUrl({})).toBe('wss://hoopslive.ch/vext/ws');
        expect(resolveSocketUrl({ VITE_API_URL: 'https://vext-backend.onrender.com' })).toBe('wss://hoopslive.ch/vext/ws');
    });
});
