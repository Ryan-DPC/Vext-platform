import { describe, expect, it } from 'bun:test';
import { computePresence, PRESENCE_TTL_MS } from './presence.service';

describe('computePresence', () => {
    const now = Date.parse('2026-12-04T20:00:00Z');

    it('en jeu tant que le heartbeat est récent', () => {
        const p = computePresence({
            presence: { status: 'in-game', game_name: 'Breachline: Overclock', platform: 'vext', updated_at: new Date(now - 30_000) }
        }, now);
        expect(p.status).toBe('in-game');
        expect(p.current_game).toBe('Breachline: Overclock');
        expect(p.platform).toBe('vext');
    });

    it('la présence en jeu expire sans heartbeat', () => {
        const p = computePresence({
            presence: { status: 'in-game', game_name: 'Counter-Strike 2', updated_at: new Date(now - PRESENCE_TTL_MS - 1000) }
        }, now);
        expect(p.status).toBe('offline');
    });

    it('en ligne avec un socket, même sans présence', () => {
        expect(computePresence({ socket_id: 'abc' }, now).status).toBe('online');
    });

    it('hors ligne pour ses amis quand il apparaît hors ligne, même connecté et en jeu', () => {
        const p = computePresence({
            appear_offline: true,
            socket_id: 'abc',
            presence: { status: 'in-game', game_name: 'Breachline: Overclock', updated_at: new Date(now - 30_000) }
        }, now);
        expect(p).toEqual({ status: 'offline' });
    });

    it('un bot est toujours au moins en ligne', () => {
        expect(computePresence({ is_bot: true }, now).status).toBe('online');
    });

    it('hors ligne par défaut', () => {
        expect(computePresence({}, now).status).toBe('offline');
    });
});
