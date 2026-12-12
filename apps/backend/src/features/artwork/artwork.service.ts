import { GameArtwork } from './artwork.model';
import { SteamApp } from '../steam-catalog/steam-catalog.model';
import { SteamCatalogService } from '../steam-catalog/steam-catalog.service';

export type ArtworkSource = 'steam' | 'steam-cdn' | 'steamgriddb' | 'none';

export interface ArtworkRequest {
    key: string;          // client-side identifier, echoed back in the response
    appid?: number;       // Steam app id, when known
    name?: string;        // display name, used for title-based lookups
}

export interface ArtworkResult {
    poster: string | null;
    header: string | null;
    source: ArtworkSource;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

// Bump when the resolution chain changes: cached misses from older versions are resolved again
export const CHAIN_VERSION = 2;
const DAY_MS = 24 * 60 * 60 * 1000;
const HIT_TTL_MS = 30 * DAY_MS;
const MISS_TTL_MS = 3 * DAY_MS;
const LOOKUP_CONCURRENCY = 6;
const HTTP_TIMEOUT_MS = 5000;
const STEAM_CDN = 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps';
const STEAM_LEGACY_CDN = 'https://cdn.akamai.steamstatic.com/steam/apps';
const STEAMGRIDDB_API = 'https://www.steamgriddb.com/api/v2';
const STEAMGRIDDB_GRID_QUERY = 'dimensions=600x900,660x930&types=static&nsfw=false&humor=false&epilepsy=false';

const EMPTY: ArtworkResult = { poster: null, header: null, source: 'none' };

// Suffixes that designate a sub-app or a mode of a game rather than a distinct title
const MODE_SUFFIX = /\s*[-–:]\s*(multiplayer|singleplayer|single player|campaign|zombies|dedicated server|beta|playtest|demo|benchmark|soundtrack|ost)\s*$/i;

/**
 * Normalizes a game title for lookups: removes trademark symbols, bracketed
 * annotations and mode suffixes ("- Multiplayer", "Playtest", ...).
 */
export function normalizeTitle(name: string): string {
    // Trademark symbols are removed before NFKC, which would turn "™" into the letters "TM"
    let title = String(name || '')
        .replace(/[®™©℠]/g, '')
        .normalize('NFKC')
        .replace(/\s*[([][^)\]]*[)\]]\s*/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    let previous = '';
    while (previous !== title) {
        previous = title;
        title = title.replace(MODE_SUFFIX, '').trim();
    }
    return title;
}

// Release-stage words that can follow a title without separator ("Battlefield 6 Open Beta")
const STAGE_SUFFIX = /\s+(open beta|closed beta|beta|alpha|playtest|demo|early access)\s*$/i;

/** Title without its release-stage suffix, used as the preferred search term. */
export function baseTitle(title: string): string {
    return normalizeTitle(title).replace(STAGE_SUFFIX, '').trim();
}

/** Cache key for a request: Steam apps by id, everything else by normalized title. */
export function cacheKey(request: Pick<ArtworkRequest, 'appid' | 'name'>): string | null {
    if (request.appid && Number.isInteger(request.appid) && request.appid > 0) return `steam:${request.appid}`;
    const title = normalizeTitle(request.name || '').toLowerCase();
    return title ? `title:${title}` : null;
}

/** Minimal SteamGridDB v2 client (https://www.steamgriddb.com/api/v2). */
export class SteamGridDbClient {
    constructor(private readonly apiKey: string, private readonly fetchImpl: FetchLike = fetch) {}

    async gridBySteamAppId(appid: number): Promise<string | null> {
        return this.firstGrid(`${STEAMGRIDDB_API}/grids/steam/${appid}?${STEAMGRIDDB_GRID_QUERY}`);
    }

    /**
     * Searches SteamGridDB by title. The base title (without "Open Beta", "Playtest", ...) is tried
     * first, an exact name match is preferred, and the first result is used only as a last resort.
     */
    async gridByTitle(title: string): Promise<string | null> {
        const candidates = [...new Set([baseTitle(title), title].filter(Boolean))];
        let firstResultId: number | null = null;
        for (const candidate of candidates) {
            const search = await this.get(`${STEAMGRIDDB_API}/search/autocomplete/${encodeURIComponent(candidate)}`);
            const games: any[] = Array.isArray(search?.data) ? search.data : [];
            if (games.length === 0) continue;
            const wanted = candidate.toLowerCase();
            const exact = games.find(g => normalizeTitle(String(g?.name || '')).toLowerCase() === wanted);
            if (exact?.id) {
                const grid = await this.firstGrid(`${STEAMGRIDDB_API}/grids/game/${exact.id}?${STEAMGRIDDB_GRID_QUERY}`);
                if (grid) return grid;
            }
            if (firstResultId === null && games[0]?.id) firstResultId = games[0].id;
        }
        return firstResultId !== null
            ? this.firstGrid(`${STEAMGRIDDB_API}/grids/game/${firstResultId}?${STEAMGRIDDB_GRID_QUERY}`)
            : null;
    }

    private async firstGrid(url: string): Promise<string | null> {
        const body = await this.get(url);
        const grids: any[] = Array.isArray(body?.data) ? body.data : [];
        const grid = grids.find(g => typeof g?.url === 'string' && g.url.startsWith('https://'));
        return grid ? grid.url : null;
    }

    private async get(url: string): Promise<any | null> {
        const res = await this.fetchImpl(url, {
            headers: { Authorization: `Bearer ${this.apiKey}`, Accept: 'application/json' },
            signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
        });
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`SteamGridDB HTTP ${res.status}`);
        return res.json();
    }
}

/**
 * Resolves game cover art through a fallback chain, cached server-side:
 *   1. Official Steam vertical capsule (store assets, including hashed paths of recent games)
 *   2. Steam CDN legacy library_600x900 path, verified with a HEAD request
 *   3. SteamGridDB grid by Steam app id, then by normalized title
 *   4. Steam landscape header (returned alongside, the client shows it letterboxed)
 * When nothing is found the client renders a generated placeholder with the game name.
 */
export class ArtworkService {
    private static readonly inFlight = new Map<string, Promise<ArtworkResult>>();
    static fetchImpl: FetchLike = fetch;

    static steamGridDb(): SteamGridDbClient | null {
        const apiKey = process.env.STEAMGRIDDB_API_KEY?.trim();
        return apiKey ? new SteamGridDbClient(apiKey, this.fetchImpl) : null;
    }

    static async resolveMany(requests: ArtworkRequest[]): Promise<Record<string, ArtworkResult>> {
        const out: Record<string, ArtworkResult> = {};
        const byCacheKey = new Map<string, ArtworkRequest>();
        const clientKeysByCacheKey = new Map<string, string[]>();

        for (const request of requests) {
            const key = cacheKey(request);
            if (!key) {
                out[request.key] = EMPTY;
                continue;
            }
            if (!byCacheKey.has(key)) byCacheKey.set(key, request);
            clientKeysByCacheKey.set(key, [...(clientKeysByCacheKey.get(key) || []), request.key]);
        }

        const sgdbEnabled = !!process.env.STEAMGRIDDB_API_KEY?.trim();
        const cached: any[] = await GameArtwork.find({ key: { $in: [...byCacheKey.keys()] } }).lean();
        const fresh = new Map<string, ArtworkResult>();
        for (const doc of cached) {
            const expired = new Date(doc.expires_at).getTime() <= Date.now();
            const retryWithSgdb = !doc.poster && sgdbEnabled && !doc.steamgriddb_tried;
            const outdatedMiss = !doc.poster && doc.chain_version !== CHAIN_VERSION;
            if (!expired && !retryWithSgdb && !outdatedMiss) fresh.set(doc.key, { poster: doc.poster, header: doc.header, source: doc.source });
        }

        const pending = [...byCacheKey.entries()].filter(([key]) => !fresh.has(key));
        const resolved = await this.resolveUncached(pending.map(([key, request]) => ({ key, request })));
        for (const [key, result] of resolved) fresh.set(key, result);
        if (pending.length > 0) {
            const counts: Record<string, number> = {};
            for (const [, result] of resolved) counts[result.source] = (counts[result.source] || 0) + 1;
            console.log(`[Artwork] resolved ${resolved.size} (cached ${fresh.size - resolved.size}, sgdb ${sgdbEnabled ? 'on' : 'off'})`, counts);
        }

        for (const [key, clientKeys] of clientKeysByCacheKey) {
            for (const clientKey of clientKeys) out[clientKey] = fresh.get(key) || EMPTY;
        }
        return out;
    }

    private static async resolveUncached(items: { key: string; request: ArtworkRequest }[]): Promise<Map<string, ArtworkResult>> {
        const results = new Map<string, ArtworkResult>();
        const work: { key: string; request: ArtworkRequest }[] = [];

        for (const item of items) {
            const running = this.inFlight.get(item.key);
            if (running) results.set(item.key, await running);
            else work.push(item);
        }
        if (work.length === 0) return results;

        // Name-only entries (Epic, EA, ...) are matched to a Steam app first, to get official art
        const steamIdByKey = new Map<string, number>();
        for (const { key, request } of work) {
            const appid = request.appid || (await this.findSteamAppIdByTitle(request.name || ''));
            if (appid) steamIdByKey.set(key, appid);
        }

        let steamAssets = new Map<number, { poster_image?: string; header_image?: string }>();
        let steamFailed = false;
        if (steamIdByKey.size > 0) {
            try {
                steamAssets = await SteamCatalogService.ensureAssets([...steamIdByKey.values()], { rethrow: true });
            } catch (e: any) {
                // Steam unavailable or rate-limited: resolve with the other sources but do not cache misses
                steamFailed = true;
                console.warn(`[Artwork] steam assets: ${e.message}`);
            }
        }

        const sgdb = this.steamGridDb();
        let index = 0;
        const worker = async () => {
            while (index < work.length) {
                const { key, request } = work[index++];
                const appid = steamIdByKey.get(key);
                const task = this.resolveOne(key, request, appid, appid ? steamAssets.get(appid) : undefined, sgdb, steamFailed && !!appid);
                this.inFlight.set(key, task);
                try {
                    results.set(key, await task);
                } finally {
                    this.inFlight.delete(key);
                }
            }
        };
        await Promise.all(Array.from({ length: Math.min(LOOKUP_CONCURRENCY, work.length) }, worker));
        return results;
    }

    private static async resolveOne(
        key: string,
        request: ArtworkRequest,
        appid: number | undefined,
        steam: { poster_image?: string; header_image?: string } | undefined,
        sgdb: SteamGridDbClient | null,
        steamFailed = false
    ): Promise<ArtworkResult> {
        let result: ArtworkResult = { poster: null, header: steam?.header_image || null, source: 'none' };
        let transientFailure = steamFailed;

        if (steam?.poster_image) {
            result = { ...result, poster: steam.poster_image, source: 'steam' };
        } else if (appid) {
            const legacy = await this.firstExistingImage([
                `${STEAM_LEGACY_CDN}/${appid}/library_600x900_2x.jpg`,
                `${STEAM_CDN}/${appid}/library_600x900.jpg`
            ]);
            if (legacy) result = { ...result, poster: legacy, source: 'steam-cdn' };
        }

        if (!result.poster && sgdb) {
            try {
                const title = normalizeTitle(request.name || '');
                const grid = (appid ? await sgdb.gridBySteamAppId(appid) : null) || (title ? await sgdb.gridByTitle(title) : null);
                if (grid) result = { ...result, poster: grid, source: 'steamgriddb' };
            } catch (e: any) {
                transientFailure = true;
                console.warn(`[Artwork] steamgriddb ${key}: ${e.message}`);
            }
        }

        if (!result.header && appid && !result.poster) {
            const header = await this.firstExistingImage([`${STEAM_CDN}/${appid}/header.jpg`]);
            if (header) result = { ...result, header };
        }

        if (!transientFailure || result.poster) {
            const now = Date.now();
            await GameArtwork.updateOne(
                { key },
                {
                    $set: {
                        ...result,
                        steamgriddb_tried: !!sgdb,
                        chain_version: CHAIN_VERSION,
                        resolved_at: new Date(now),
                        expires_at: new Date(now + (result.poster ? HIT_TTL_MS : MISS_TTL_MS))
                    }
                },
                { upsert: true }
            ).catch((e: any) => console.warn(`[Artwork] cache write ${key}: ${e.message}`));
        }
        return result;
    }

    /** Finds the most popular Steam game whose name matches the normalized title exactly. */
    private static async findSteamAppIdByTitle(name: string): Promise<number | null> {
        const title = normalizeTitle(name).toLowerCase();
        if (!title) return null;
        const doc: any = await SteamApp.findOne({ name_lower: title, unavailable_at: null })
            .sort({ popularity_score: -1 })
            .select('appid')
            .lean();
        return doc?.appid || null;
    }

    /** Returns the first URL that answers 200 with an image content type. */
    private static async firstExistingImage(urls: string[]): Promise<string | null> {
        for (const url of urls) {
            try {
                const res = await this.fetchImpl(url, { method: 'HEAD', signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
                if (res.ok && (res.headers.get('content-type') || '').startsWith('image/')) return url;
            } catch {
                /* network error: try the next candidate */
            }
        }
        return null;
    }
}
