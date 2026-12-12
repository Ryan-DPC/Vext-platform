import { defineStore } from 'pinia'
import axios from 'axios'
import tauriAPI from '../tauri-adapter'
import { coverPlaceholder, resolveCovers, type CoverRequest, type CoverResult } from '../utils/gameCover'

type CoverMap = Record<string, CoverResult>

const steamCoverKey = (g: any) => `steam:${g.app_id}`
const epicCoverKey = (g: any) => `epic:${g.app_name || g.name}`
const eaCoverKey = (g: any) => `ea:${g.folder_name || g.name}`

/**
 * Picks the image to display for a third-party game: resolved poster, then the
 * landscape header, then the platform-provided image, then a generated placeholder.
 */
function coverFields(covers: CoverMap, key: string, name: string, platformImage?: string) {
    const cover = covers[key]
    if (cover) {
        return {
            image_url: cover.poster || cover.header || coverPlaceholder(name),
            fallback_header_url: cover.poster ? cover.header : null
        }
    }
    return { image_url: platformImage || coverPlaceholder(name), fallback_header_url: null }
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
        covers: {} as CoverMap
    }),
    getters: {
        getFilteredGames: (state) => (category: string) => {
            if (!category || category === 'trending') return state.games
            if (category === 'new') return state.newGames
            if (category === 'top') return [...state.games].sort((a, b) => (b.rating || 0) - (a.rating || 0))
            return state.games.filter(g => g.genre?.toLowerCase() === category.toLowerCase())
        },
        allUnifiedGames: (state) => {
            const mappedSteam = state.steamGames.map(sg => ({
                _id: sg.id,
                game_name: sg.name,
                ...coverFields(state.covers, steamCoverKey(sg), sg.name, sg.image_url),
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
            }))

            const mappedEpic = state.epicGames.map(eg => ({
                _id: eg.id,
                game_name: eg.name,
                // The Epic scanner only provides a generic store banner: never show it as a cover
                ...coverFields(state.covers, epicCoverKey(eg), eg.name),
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
                ...coverFields(state.covers, eaCoverKey(ea), ea.name),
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

                const merged = Array.from(mergedMap.values())
                merged.sort((a, b) => (a.name || '').toLowerCase().localeCompare((b.name || '').toLowerCase()))
                this.steamGames = merged
                if (token) void this.applyCovers(this.steamGames.map((g: any) => ({ key: steamCoverKey(g), appid: Number(g.app_id) || undefined, name: g.name })))
            } catch (error) {
                console.error('Failed to scan Steam games:', error)
            } finally {
                this.isScanningSteam = false
            }
        },
        /** Resolves covers server-side (Steam, SteamGridDB, cached) for games not resolved yet. */
        async applyCovers(requests: CoverRequest[]) {
            const pending = requests.filter(r => !this.covers[r.key])
            if (pending.length === 0) return
            const resolved = await resolveCovers(pending)
            if (Object.keys(resolved).length) this.covers = { ...this.covers, ...resolved }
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
                let featured = [...this.games]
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
