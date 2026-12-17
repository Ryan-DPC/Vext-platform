import { defineStore } from 'pinia'
import axios from 'axios'
import tauriAPI from '../tauri-adapter'
import { cleanSteamLibrary } from '../utils/steamLibrary'
import { coverPlaceholder, resolveCovers, type CoverRequest, type CoverResult } from '../utils/gameCover'

type CoverMap = Record<string, CoverResult>
type PendingCoverMap = Record<string, true>

// v3: v2 could hold Steam 2x capsules (404 on older games) and Steam-generated portraits
const COVER_CACHE_STORAGE_KEY = 'vext:cover-cache:v3'
const LEGACY_COVER_CACHE_KEYS = ['vext:cover-cache:v1', 'vext:cover-cache:v2']
// Steam games obtained in Vext ("Get"): they belong to the Vext library even before Steam grants the licence
const CLAIMED_STEAM_KEY = 'vextClaimedSteamGameItems'
// Before v0.2.45 only the app ids were saved, without the data needed to show the game
const LEGACY_CLAIMED_ID_KEY = 'vextClaimedSteamGames'

const steamGameKey = (game: any) => String(game?.app_id || game?.id || '')

export function loadClaimedSteamGames(): any[] {
    try {
        localStorage.removeItem(LEGACY_CLAIMED_ID_KEY)
        const parsed = JSON.parse(localStorage.getItem(CLAIMED_STEAM_KEY) || '[]')
        return Array.isArray(parsed) ? parsed.filter((g: any) => steamGameKey(g)) : []
    } catch {
        return []
    }
}

function saveClaimedSteamGames(items: any[]) {
    try {
        localStorage.setItem(CLAIMED_STEAM_KEY, JSON.stringify(items))
    } catch {
        // Storage full or unavailable: the claim only lasts for this session
    }
}

const byName = (a: any, b: any) => (a.name || '').toLowerCase().localeCompare((b.name || '').toLowerCase())

/** Resolved covers are reused across app launches for this long. */
export const COVER_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000

interface StoredCoverCache {
    savedAt: number
    covers: CoverMap
}

/** Reads the covers resolved during previous sessions, so the right artwork shows on first paint. */
export function loadCoverCache(now: number = Date.now()): CoverMap {
    try {
        const raw = localStorage.getItem(COVER_CACHE_STORAGE_KEY)
        if (!raw) return {}
        const parsed = JSON.parse(raw) as StoredCoverCache
        if (!parsed || typeof parsed.savedAt !== 'number' || !parsed.covers || now - parsed.savedAt > COVER_CACHE_TTL_MS) {
            localStorage.removeItem(COVER_CACHE_STORAGE_KEY)
            return {}
        }
        return parsed.covers
    } catch {
        return {}
    }
}

/**
 * Saves resolved covers, keeping the original save time so entries still expire after the TTL.
 * Misses (no poster and no header) are not persisted: they are asked again at the next launch.
 */
export function saveCoverCache(covers: CoverMap, now: number = Date.now()) {
    try {
        for (const legacyKey of LEGACY_COVER_CACHE_KEYS) localStorage.removeItem(legacyKey)
        const hits = Object.fromEntries(Object.entries(covers).filter(([, cover]) => !!(cover?.poster || cover?.header)))
        let savedAt = now
        const raw = localStorage.getItem(COVER_CACHE_STORAGE_KEY)
        if (raw) {
            const previous = JSON.parse(raw) as Partial<StoredCoverCache>
            if (typeof previous?.savedAt === 'number' && now - previous.savedAt <= COVER_CACHE_TTL_MS) savedAt = previous.savedAt
        }
        const payload: StoredCoverCache = { savedAt, covers: hits }
        localStorage.setItem(COVER_CACHE_STORAGE_KEY, JSON.stringify(payload))
    } catch {
        // Storage full or unavailable: covers are simply resolved again next launch
    }
}

/**
 * Name to display for a Steam game: the scanned name, or the store name resolved by the
 * backend when the desktop scan only produced a placeholder ("Steam Game (123)").
 */
export function steamDisplayName(scannedName: string | undefined, cover: CoverResult | undefined): string {
    const isPlaceholder = !scannedName || /^Steam Game \(\d+\)$/.test(scannedName.trim())
    return isPlaceholder && cover?.name ? cover.name : (scannedName || '')
}

const steamCoverKey = (g: any) => `steam:${g.app_id}`
const epicCoverKey = (g: any) => `epic:${g.app_name || g.name}`
const eaCoverKey = (g: any) => `ea:${g.folder_name || g.name}`

/**
 * Picks the image to display for a third-party game: resolved poster, then the
 * landscape header, then the platform-provided image, then a generated placeholder.
 * While the cover is being resolved, no image is chosen (`cover_pending`), so the
 * card never shows a first image that is then swapped for another one.
 */
export function coverFields(covers: CoverMap, pending: PendingCoverMap, key: string, name: string, platformImage?: string) {
    const cover = covers[key]
    if (cover) {
        return {
            image_url: cover.poster || cover.header || coverPlaceholder(name),
            fallback_header_url: cover.poster ? cover.header : null,
            cover_pending: false
        }
    }
    if (pending[key]) {
        return { image_url: null, fallback_header_url: null, cover_pending: true }
    }
    return { image_url: platformImage || coverPlaceholder(name), fallback_header_url: null, cover_pending: false }
}

export const useGameStore = defineStore('game', {
    state: () => ({
        games: [] as any[],
        myGames: [] as any[],
        steamGames: [] as any[],
        epicGames: [] as any[],
        eaGames: [] as any[],
        newGames: [] as any[],
        featuredGames: [] as any[],
        isLoading: false,
        isScanningSteam: false,
        isScanningEpic: false,
        covers: loadCoverCache() as CoverMap,
        pendingCovers: {} as PendingCoverMap
    }),
    getters: {
        getFilteredGames: (state) => (category: string) => {
            if (!category || category === 'trending') return state.games
            if (category === 'new') return state.newGames
            if (category === 'top') return [...state.games].sort((a, b) => (b.rating || 0) - (a.rating || 0))
            return state.games.filter(g => g.genre?.toLowerCase() === category.toLowerCase())
        },
        allUnifiedGames: (state) => {
            // steamGames keeps every owned app (ownership checks); the library hides duplicates and test builds
            // Store names are applied first, so unnamed soundtracks and tools are filtered like the others
            const namedSteam = state.steamGames.map(sg => ({ ...sg, name: steamDisplayName(sg.name, state.covers[steamCoverKey(sg)]) }))
            const mappedSteam = cleanSteamLibrary(namedSteam).map(sg => {
                return {
                    _id: sg.id,
                    game_name: sg.name,
                    ...coverFields(state.covers, state.pendingCovers, steamCoverKey(sg), sg.name, sg.image_url),
                    hero_url: sg.hero_url,
                    fallback_logo_url: sg.fallback_logo_url,
                    installed: sg.installed ?? false,
                    update_available: !!sg.update_available,
                    platform: 'steam',
                    app_id: sg.app_id,
                    folder_name: sg.folder_name,
                    genre: 'Steam Game',
                    install_path: sg.install_path,
                    is_third_party: true
                }
            })

            const mappedEpic = state.epicGames.map(eg => ({
                _id: eg.id,
                game_name: eg.name,
                // The Epic scanner only provides a generic store banner: never show it as a cover
                ...coverFields(state.covers, state.pendingCovers, epicCoverKey(eg), eg.name),
                hero_url: eg.hero_url,
                installed: eg.installed ?? false,
                platform: 'epic',
                app_name: eg.app_name,
                folder_name: eg.folder_name,
                genre: 'Epic Game',
                install_path: eg.install_path,
                is_third_party: true
            }))

            const mappedEa = state.eaGames.map(ea => ({
                _id: ea.id,
                game_name: ea.name,
                ...coverFields(state.covers, state.pendingCovers, eaCoverKey(ea), ea.name),
                installed: ea.installed ?? true,
                platform: 'ea',
                folder_name: ea.folder_name,
                genre: 'EA Game',
                install_path: ea.install_path,
                is_third_party: true
            }))

            return [...state.myGames, ...mappedSteam, ...mappedEpic, ...mappedEa]
        }
    },
    actions: {
        async scanSteamGames(forceRefreshApi = false) {
            this.isScanningSteam = true
            try {
                const token = localStorage.getItem('token') || sessionStorage.getItem('token')
                const [localRes, apiRes] = await Promise.allSettled([
                    tauriAPI.scanSteamGames(),
                    token
                        ? axios.get(`/steam/owned-games${forceRefreshApi ? '?refresh=1' : ''}`)
                        : Promise.resolve(null)
                ])

                const localGames: any[] = localRes.status === 'fulfilled' && Array.isArray(localRes.value)
                    ? localRes.value
                    : []
                const apiGames: any[] =
                    apiRes.status === 'fulfilled' && apiRes.value?.data?.games
                        ? apiRes.value.data.games
                        : []

                const mergedMap = new Map<string, any>()

                for (const g of localGames) {
                    if (!g?.app_id) continue
                    mergedMap.set(String(g.app_id), { ...g })
                }

                for (const ag of apiGames) {
                    if (!ag?.app_id) continue
                    const key = String(ag.app_id)
                    const existing = mergedMap.get(key)
                    if (existing) {
                        const isPlaceholder = !existing.name || existing.name.startsWith('Steam Game (')
                        mergedMap.set(key, {
                            ...existing,
                            name: isPlaceholder && ag.name ? ag.name : existing.name,
                            fallback_logo_url: ag.fallback_logo_url || existing.fallback_logo_url,
                            playtime_forever: ag.playtime_forever ?? existing.playtime_forever
                        })
                    } else {
                        mergedMap.set(key, { ...ag, installed: false })
                    }
                }

                for (const claimed of loadClaimedSteamGames()) {
                    const key = steamGameKey(claimed)
                    if (!mergedMap.has(key)) mergedMap.set(key, { ...claimed, installed: false, vext_claimed: true })
                }

                const merged = Array.from(mergedMap.values())
                merged.sort(byName)
                this.steamGames = merged
                if (token) void this.applyCovers(this.steamGames.map((g: any) => ({ key: steamCoverKey(g), appid: Number(g.app_id) || undefined, name: g.name })))
            } catch (error) {
                console.error('Failed to scan Steam games:', error)
            } finally {
                this.isScanningSteam = false
            }
        },
        /**
         * Adds a free Steam game to the Vext library without opening Steam. The Steam licence is
         * obtained later, when the game is installed from Vext.
         */
        claimFreeSteamGame(game: any) {
            const key = steamGameKey(game)
            if (!key) return
            const claimed = { ...game, app_id: key, installed: false, vext_claimed: true }
            const existing = loadClaimedSteamGames()
            if (!existing.some((g: any) => steamGameKey(g) === key)) saveClaimedSteamGames([...existing, claimed])
            if (!this.steamGames.some((g: any) => steamGameKey(g) === key)) {
                this.steamGames = [...this.steamGames, claimed].sort(byName)
            }
            if (localStorage.getItem('token') || sessionStorage.getItem('token')) {
                void this.applyCovers([{ key: steamCoverKey(claimed), appid: Number(key) || undefined, name: claimed.name }])
            }
        },
        /** Resolves covers server-side (Steam, SteamGridDB, cached) for games not resolved yet. */
        async applyCovers(requests: CoverRequest[]) {
            const pending = requests.filter(r => r.key && !this.covers[r.key] && !this.pendingCovers[r.key])
            if (pending.length === 0) return
            this.pendingCovers = { ...this.pendingCovers, ...Object.fromEntries(pending.map(r => [r.key, true as const])) }
            try {
                // Covers are applied batch by batch so the library fills in progressively
                await resolveCovers(pending, (batch) => {
                    this.covers = { ...this.covers, ...batch }
                    saveCoverCache(this.covers)
                })
            } finally {
                // Unresolved keys fall back to the platform image or the generated cover
                const remaining = { ...this.pendingCovers }
                for (const r of pending) delete remaining[r.key]
                this.pendingCovers = remaining
            }
        },
        async scanEpicGames() {
            this.isScanningEpic = true
            try {
                const results = await tauriAPI.scanEpicGames()
                this.epicGames = results || []
                void this.applyCovers(this.epicGames.map((g: any) => ({ key: epicCoverKey(g), name: g.name })))
            } catch (error) {
                console.error('Failed to scan Epic games:', error)
            } finally {
                this.isScanningEpic = false
            }
        },
        async scanEaGames() {
            try {
                const results = await tauriAPI.scanEaGames()
                this.eaGames = results || []
                void this.applyCovers(this.eaGames.map((g: any) => ({ key: eaCoverKey(g), name: g.name })))
            } catch (error) {
                console.error('Failed to scan EA games:', error)
            }
        },
        async scanAllPlatforms() {
            await Promise.allSettled([
                this.scanSteamGames(),
                this.scanEpicGames(),
                this.scanEaGames(),
                this.fetchMyGames()
            ])
        },
        async fetchHomeData() {
            this.isLoading = true
            try {
                const response = await axios.get('/games/all')
                this.games = Array.isArray(response.data) ? response.data : (response.data.games || [])
                this.newGames = response.data.newGames || []

                // Populate featuredGames
                const featured = [...this.games]
                this.featuredGames = featured.slice(0, 4)
            } catch (error) {
                console.error('Failed to fetch home data:', error)
            } finally {
                this.isLoading = false
            }
        },
        async fetchMyGames() {
            this.isLoading = true
            try {
                const response = await axios.get('/library/my-games')
                const list: any[] = response.data || []
                const installPath = localStorage.getItem('vextInstallPath') || localStorage.getItem('etherInstallPath')
                if (installPath && ((window as any).__TAURI__ || (window as any).__TAURI_INTERNALS__)) {
                    await Promise.all(
                        list.map(async (g: any) => {
                            const folder = g.folder_name || g.slug || String(g._id || '')
                            if (!folder) return
                            try {
                                const exists = await tauriAPI.checkGameInstalled(installPath, folder)
                                if (exists) g.installed = true
                            } catch {}
                        })
                    )
                }
                this.myGames = list
            } catch (error) {
                console.error('Failed to fetch my games:', error)
            } finally {
                this.isLoading = false
            }
        }
    }
})
