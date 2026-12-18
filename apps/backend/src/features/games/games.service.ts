
import Games, { GameModel } from './game.model';
import { GitHubService } from '../../services/github.service';

import { redisService } from '../../services/redis.service';
import { canServeFromR2, getR2PublicUrl, isR2Enabled } from '../../services/r2.service';
import { readHostedMeta } from './game-files.routes';

export interface GameSearchFilters {
    q?: string;
    genre?: string;
    minPrice?: number;
    maxPrice?: number;
    minRating?: number;
    sort?: 'price_asc' | 'price_desc' | 'rating_desc' | 'name_asc';
}

export function filterGames(games: any[], filters: GameSearchFilters = {}): any[] {
    let result = games.filter((game) => {
        if (filters.q) {
            const needle = filters.q.trim().toLowerCase();
            const name = String(game.game_name || '').toLowerCase();
            const desc = String(game.description || '').toLowerCase();
            const dev = String(game.developer || '').toLowerCase();
            if (!name.includes(needle) && !desc.includes(needle) && !dev.includes(needle)) {
                return false;
            }
        }

        if (filters.genre) {
            const targetGenre = filters.genre.trim().toLowerCase();
            const gameGenre = String(game.genre || '').toLowerCase();
            if (!gameGenre.includes(targetGenre)) {
                return false;
            }
        }

        const price = Number(game.price ?? 0);
        if (filters.minPrice !== undefined && !Number.isNaN(filters.minPrice) && price < filters.minPrice) {
            return false;
        }
        if (filters.maxPrice !== undefined && !Number.isNaN(filters.maxPrice) && price > filters.maxPrice) {
            return false;
        }

        if (filters.minRating !== undefined && !Number.isNaN(filters.minRating)) {
            const rating = Number(game.rating ?? game.averageRating ?? 0);
            if (rating < filters.minRating) {
                return false;
            }
        }

        return true;
    });

    if (filters.sort === 'price_asc') {
        result = [...result].sort((a, b) => Number(a.price ?? 0) - Number(b.price ?? 0));
    } else if (filters.sort === 'price_desc') {
        result = [...result].sort((a, b) => Number(b.price ?? 0) - Number(a.price ?? 0));
    } else if (filters.sort === 'rating_desc') {
        result = [...result].sort((a, b) => Number(b.rating ?? b.averageRating ?? 0) - Number(a.rating ?? a.averageRating ?? 0));
    } else if (filters.sort === 'name_asc') {
        result = [...result].sort((a, b) => String(a.game_name || '').localeCompare(String(b.game_name || '')));
    }

    return result;
}

export class GamesService {
    static async getAllGames() {
        const cacheKey = 'games:all';

        // 1. Try Redis Cache
        try {
            const cached = await redisService.get(cacheKey);
            if (cached) {
                return JSON.parse(cached);
            }
        } catch (e: any) {
            console.warn('[Games] Redis read error:', e.message);
        }

        // 2. Source de vérité : la base de données
        const dbGames = await GameModel.find().lean();
        const formattedGames = dbGames.map((g: any) => ({ id: g._id.toString(), ...g }));

        // Cache DB results with 24h TTL
        try {
            await redisService.setWithTTL(cacheKey, JSON.stringify(formattedGames));
        } catch (e) { }

        return formattedGames;
    }

    static async searchGames(filters: GameSearchFilters = {}) {
        const allGames = await this.getAllGames();
        return filterGames(allGames, filters);
    }

    static async getGameDetails(folderName: string, _userId: string | null = null) {
        const cacheKey = `game:details:${folderName}`;

        // 1. Try Cache
        try {
            const cached = await redisService.get(cacheKey);
            if (cached) {
                const cachedGame = JSON.parse(cached);
                return {
                    game: cachedGame,
                    userOwnsGame: true,
                    ownershipInfo: null
                };
            }
        } catch (e: any) {
            console.warn('[Games] Cache read error:', e.message);
        }

        // 2. Get Metadata
        const game = await this.getGameByName(folderName);
        if (!game) {
            throw new Error('Game not found.');
        }

        // 3. Enhance with GitHub Info
        let latestRelease = null;
        if (game.github_url) {
            try {
                const ghService = new GitHubService();
                const repoInfo = ghService.parseUrl(game.github_url);
                if (repoInfo) {
                    latestRelease = await ghService.getLatestRelease(repoInfo.owner, repoInfo.repo);
                }
            } catch (ghError: any) {
                console.warn(`[Games] Failed to fetch GitHub info for ${folderName}:`, ghError.message);
            }
        }

        // Build hébergé sur Vext (publié par package-and-publish) : c'est la version de référence
        const hosted = readHostedMeta(game.folder_name || folderName);
        const hostedVersion = hosted?.version ? hosted.version.replace(/^v/i, '') : null;
        const fallbackVersion = latestRelease ? latestRelease.version : game.version;

        const enhancedGame = {
            ...game,
            version: hostedVersion ?? fallbackVersion,
            latestVersion: hostedVersion ?? fallbackVersion,
            downloadUrl: latestRelease ? latestRelease.downloadUrl : game.downloadUrl,
            releaseNotes: latestRelease ? latestRelease.changelog : '',
            publishedAt: hosted?.publishedAt ?? (latestRelease ? latestRelease.publishedAt : game.updated_at)
        };

        // 4. Save to Cache
        // Stubbed for now

        return {
            game: enhancedGame,
            userOwnsGame: true,
            ownershipInfo: null
        };
    }

    static async getGameByName(idOrName: string) {
        const allGames = await this.getAllGames();
        const game = allGames.find((g: any) => g.id === idOrName || g.folder_name === idOrName);
        if (game) return game;
        return await Games.getGameByName(idOrName);
    }

    static async addGame(gameData: any) {
        const result = await Games.addGame(gameData);
        // Invalidate 'games:all' cache to reflect new list
        try { await redisService.del('games:all'); } catch (e) { }
        return result;
    }

    static async updateGameVersion(gameId: string, version: string, manifestUrl: string, zipUrl: string) {
        const result = await Games.updateGameVersion(gameId, version, manifestUrl, zipUrl);
        // Invalidate specific game details and global list
        try {
            await Promise.all([
                redisService.del('games:all'),
                redisService.deletePattern(`game:details:*${gameId}*`) // Invalidate details for this game if name matches or just use pattern
            ]);
        } catch (e) { }
        return result;
    }

    static async getManifestUrl(folderName: string) {
        // Implementation based on original controller/routes logic if it existed,
        // but it looks like it just returns a generic URL or similar?
        // Original controller says: await GamesService.getManifestUrl(folder_name);
        // But original GamesService source provided earlier did NOT have getManifestUrl method visible!
        // It must have been added or involved another service. 
        // Based on routes.js: router.get('/:id/manifest-url', ...);
        // Let's implement a logical fallback.
        const game = await this.getGameByName(folderName);
        if (!game) throw new Error('Game not found');
        return game.manifestUrl;
    }

    static async getManifest(id: string) {
        const game = await this.getGameByName(id);
        if (!game) {
            throw new Error('Game not found');
        }

        // Build hébergé sur R2 (CDN) avec backup VPS (prioritaire sur GitHub)
        const slug = game.folder_name || id;
        const hosted = readHostedMeta(slug);
        if (hosted) {
            const base = (process.env.BACKEND_URL || '').replace(/\/$/, '');
            const vpsUrl = `${base}/api/games/files/${encodeURIComponent(slug)}/${encodeURIComponent(hosted.file)}`;
            const allowR2 = canServeFromR2();
            const r2Url = allowR2 ? (hosted.r2Url || (isR2Enabled() ? getR2PublicUrl(`games/${slug}/${hosted.file}`) : null)) : null;
            const primaryUrl = r2Url || vpsUrl;
            return {
                gameName: game.game_name || game.name,
                version: hosted.version,
                description: game.description,
                platform: 'windows',
                entryPoint: hosted.entryPoint || game.entryPoint || 'Game.exe',
                downloadUrl: primaryUrl,
                zipUrl: primaryUrl,
                backupUrl: vpsUrl,
                publishedAt: hosted.publishedAt
            };
        }

        if (!game.github_url) {
            // Check DB explicitly
            const dbGame = await Games.getGameByName(id);
            if (dbGame && dbGame.github_url) {
                game.github_url = dbGame.github_url;
            }
        }

        if (!game.github_url) {
            return {
                gameName: game.game_name || game.name,
                version: game.version || '1.0.0',
                description: game.description,
                platform: 'windows',
                entryPoint: game.entryPoint || 'Game.exe',
                downloadUrl: game.zipUrl || game.downloadUrl
            };
        }

        try {
            const ghService = new GitHubService();
            const repoInfo = ghService.parseUrl(game.github_url);

            if (!repoInfo) {
                return {
                    gameName: game.game_name || game.name,
                    version: game.version || '0.0.0',
                    description: game.description,
                    platform: 'windows',
                    entryPoint: game.entryPoint || 'Game.exe',
                    downloadUrl: null
                };
            }

            const release = await ghService.getLatestRelease(repoInfo.owner, repoInfo.repo);

            return {
                gameName: game.game_name || game.name,
                version: release!.version,
                description: game.description,
                platform: 'windows',
                entryPoint: game.entryPoint || 'Game.exe',
                downloadUrl: release!.downloadUrl,
                zipUrl: release!.downloadUrl,
                releaseNotes: release!.changelog,
                publishedAt: release!.publishedAt
            };

        } catch (error: any) {
            console.error(`[Manifest] Failed to fetch GitHub release for ${id}:`, error.message);
            return {
                gameName: game.game_name || game.name,
                version: game.version || '0.0.0',
                description: game.description,
                platform: 'windows',
                entryPoint: game.entryPoint || 'Game.exe',
                downloadUrl: game.zipUrl || null,
                error: 'Failed to fetch latest release info'
            };
        }
    }
}
