import { describe, expect, test } from 'bun:test';
import { baseTitle, cacheKey, normalizeTitle, SteamGridDbClient } from './artwork.service';

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('normalizeTitle', () => {
    test('removes trademark symbols', () => {
        expect(normalizeTitle('Call of Duty®: Modern Warfare®')).toBe('Call of Duty: Modern Warfare');
        expect(normalizeTitle('Batman™: Arkham Knight')).toBe('Batman: Arkham Knight');
    });

    test('removes mode suffixes of sub-apps', () => {
        expect(normalizeTitle('Call of Duty: Black Ops - Multiplayer')).toBe('Call of Duty: Black Ops');
        expect(normalizeTitle('Some Game Playtest')).toBe('Some Game Playtest');
        expect(normalizeTitle('Some Game - Playtest')).toBe('Some Game');
    });

    test('removes bracketed annotations and extra spaces', () => {
        expect(normalizeTitle('  ARK: Survival Of The Fittest  (Beta) ')).toBe('ARK: Survival Of The Fittest');
    });
});

describe('baseTitle', () => {
    test('removes release-stage suffixes without separator', () => {
        expect(baseTitle('Battlefield™ 6 Open Beta')).toBe('Battlefield 6');
        expect(baseTitle('ARC Raiders Playtest')).toBe('ARC Raiders');
        expect(baseTitle('Call of Duty®: Modern Warfare 4 - Beta')).toBe('Call of Duty: Modern Warfare 4');
        expect(baseTitle('AION 2')).toBe('AION 2');
    });
});

describe('cacheKey', () => {
    test('uses the Steam app id when available', () => {
        expect(cacheKey({ appid: 42700, name: 'Call of Duty: Black Ops' })).toBe('steam:42700');
    });

    test('falls back to the normalized lowercase title', () => {
        expect(cacheKey({ name: 'Fortnite®' })).toBe('title:fortnite');
    });

    test('returns null without app id nor name', () => {
        expect(cacheKey({})).toBeNull();
        expect(cacheKey({ appid: -1, name: ' ' })).toBeNull();
    });
});

describe('SteamGridDbClient', () => {
    test('returns the first grid for a Steam app id and sends the API key', async () => {
        const calls: { url: string; auth: string | null }[] = [];
        const client = new SteamGridDbClient('secret', async (url, init) => {
            calls.push({ url, auth: new Headers(init?.headers).get('authorization') });
            return json({ success: true, data: [{ url: 'https://cdn2.steamgriddb.com/grid/a.png' }] });
        });
        expect(await client.gridBySteamAppId(42700)).toBe('https://cdn2.steamgriddb.com/grid/a.png');
        expect(calls[0].url).toContain('/grids/steam/42700?dimensions=600x900');
        expect(calls[0].auth).toBe('Bearer secret');
    });

    test('returns null when the game is unknown', async () => {
        const client = new SteamGridDbClient('secret', async () => json({ success: false }, 404));
        expect(await client.gridBySteamAppId(1)).toBeNull();
    });

    test('searches by title and prefers the exact match', async () => {
        const client = new SteamGridDbClient('secret', async (url) => {
            if (url.includes('/search/autocomplete/')) {
                return json({ success: true, data: [{ id: 1, name: 'Call of Duty: Black Ops II' }, { id: 2, name: 'Call of Duty®: Black Ops' }] });
            }
            if (url.includes('/grids/game/2?')) return json({ success: true, data: [{ url: 'https://cdn2.steamgriddb.com/grid/bo.png' }] });
            return json({ success: true, data: [] });
        });
        expect(await client.gridByTitle('Call of Duty: Black Ops')).toBe('https://cdn2.steamgriddb.com/grid/bo.png');
    });

    test('prefers the base title over the beta when searching', async () => {
        const searched: string[] = [];
        const client = new SteamGridDbClient('secret', async (url) => {
            if (url.includes('/search/autocomplete/')) {
                const term = decodeURIComponent(url.split('/search/autocomplete/')[1]);
                searched.push(term);
                return json({ success: true, data: term === 'Battlefield 6' ? [{ id: 7, name: 'Battlefield 6' }] : [] });
            }
            if (url.includes('/grids/game/7?')) return json({ success: true, data: [{ url: 'https://cdn2.steamgriddb.com/grid/bf6.png' }] });
            return json({ success: true, data: [] });
        });
        expect(await client.gridByTitle('Battlefield 6 Open Beta')).toBe('https://cdn2.steamgriddb.com/grid/bf6.png');
        expect(searched[0]).toBe('Battlefield 6');
    });

    test('throws on server errors so the miss is not cached', async () => {
        const client = new SteamGridDbClient('secret', async () => json({}, 500));
        await expect(client.gridBySteamAppId(1)).rejects.toThrow('SteamGridDB HTTP 500');
    });
});
