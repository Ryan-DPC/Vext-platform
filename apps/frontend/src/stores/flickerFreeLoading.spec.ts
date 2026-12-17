import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import axios from 'axios'
import { useFriendsStore } from './friendsStore'
import { useItemStore } from './itemStore'
import { useMarketplaceStore } from './marketplaceStore'
import { useGameStore, loadCoverCache, saveCoverCache, coverFields, COVER_CACHE_TTL_MS } from './gameStore'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(r => { resolve = r })
  return { promise, resolve }
}

describe('flicker-free page loading', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    useFriendsStore().reset()
  })

  describe('friendsStore', () => {
    it('shows loading only for the first fetch, then refreshes silently', async () => {
      const store = useFriendsStore()
      const pending = deferred<any>()
      vi.spyOn(axios, 'get').mockReturnValueOnce(pending.promise)

      const first = store.fetchFriends()
      expect(store.loading).toBe(true)
      pending.resolve({ data: [{ id: '1', username: 'a', status: 'online' }] })
      await first
      expect(store.loaded).toBe(true)

      const refresh = deferred<any>()
      vi.spyOn(axios, 'get').mockReturnValueOnce(refresh.promise)
      const second = store.fetchFriends()
      expect(store.loading).toBe(false)
      expect(store.friends).toHaveLength(1)
      refresh.resolve({ data: [{ id: '1', username: 'a', status: 'offline' }] })
      await second
      expect(store.friends[0]?.status).toBe('offline')
    })

    it('shares one request between concurrent callers (layout, popup, page)', async () => {
      const store = useFriendsStore()
      const getSpy = vi.spyOn(axios, 'get').mockResolvedValue({ data: [] })

      await Promise.all([store.fetchFriends(), store.fetchFriends(), store.fetchFriends()])

      expect(getSpy).toHaveBeenCalledTimes(1)
    })

    it('starts a new request when forced, e.g. after a mutation', async () => {
      const store = useFriendsStore()
      const getSpy = vi.spyOn(axios, 'get').mockResolvedValue({ data: [] })

      await Promise.all([store.fetchFriends(), store.fetchFriends(true)])

      expect(getSpy).toHaveBeenCalledTimes(2)
    })

    it('keeps the list when a refresh fails', async () => {
      const store = useFriendsStore()
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.spyOn(axios, 'get')
        .mockResolvedValueOnce({ data: [{ id: '1', username: 'a', status: 'online' }] })
        .mockRejectedValueOnce(new Error('offline'))

      await store.fetchFriends()
      await store.fetchFriends()

      expect(store.friends).toHaveLength(1)
      expect(store.loaded).toBe(true)
    })

    it('reset() clears cached friends so the next account starts clean', async () => {
      const store = useFriendsStore()
      vi.spyOn(axios, 'get').mockResolvedValue({ data: [{ id: '1', username: 'a', status: 'online' }] })
      await store.fetchFriends()

      store.reset()

      expect(store.friends).toEqual([])
      expect(store.loaded).toBe(false)
    })
  })

  describe('itemStore', () => {
    it('reuses fresh items without a request and never shows loading again', async () => {
      const store = useItemStore()
      const getSpy = vi.spyOn(axios, 'get').mockResolvedValue({ data: [] })

      await store.fetchStoreItems()
      expect(store.loaded).toBe(true)
      await store.fetchStoreItems()

      expect(getSpy).toHaveBeenCalledTimes(1)
    })

    it('marks an empty first result as loaded (empty state, no skeleton loop)', async () => {
      const store = useItemStore()
      vi.spyOn(axios, 'get').mockResolvedValue({ data: { items: [] } })

      await store.fetchStoreItems()

      expect(store.loaded).toBe(true)
      expect(store.isLoading).toBe(false)
      expect(store.storeItems).toEqual([])
    })

    it('keeps current items on screen while new filters load', async () => {
      const store = useItemStore()
      vi.spyOn(axios, 'get').mockResolvedValueOnce({ data: [{ id: 'a' }] })
      await store.fetchStoreItems()

      const pending = deferred<any>()
      vi.spyOn(axios, 'get').mockReturnValueOnce(pending.promise)
      const filtered = store.fetchStoreItems({ rarity: 'epic' })
      expect(store.isLoading).toBe(false)
      expect(store.storeItems).toEqual([{ id: 'a' }])

      pending.resolve({ data: [{ id: 'b' }] })
      await filtered
      expect(store.storeItems).toEqual([{ id: 'b' }])
    })

    it('ignores a slow response from an older request', async () => {
      const store = useItemStore()
      const slow = deferred<any>()
      const fast = deferred<any>()
      vi.spyOn(axios, 'get').mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise)

      const older = store.fetchStoreItems({ rarity: 'common' })
      const newer = store.fetchStoreItems({ rarity: 'epic' })
      fast.resolve({ data: [{ id: 'epic' }] })
      await newer
      slow.resolve({ data: [{ id: 'common' }] })
      await older

      expect(store.storeItems).toEqual([{ id: 'epic' }])
    })
  })

  describe('marketplaceStore', () => {
    it('reuses fresh listings and refetches when forced', async () => {
      const store = useMarketplaceStore()
      const getSpy = vi.spyOn(axios, 'get').mockResolvedValue({ data: [] })

      await store.fetchUsedGames()
      await store.fetchUsedGames()
      expect(getSpy).toHaveBeenCalledTimes(1)

      await store.fetchUsedGames({}, true)
      expect(getSpy).toHaveBeenCalledTimes(2)
    })

    it('tracks whether active sales were loaded, so the empty state never shows early', async () => {
      const store = useMarketplaceStore()
      vi.spyOn(axios, 'get').mockResolvedValue({ data: [] })
      expect(store.activeSalesLoaded).toBe(false)

      await store.fetchActiveSales()

      expect(store.activeSalesLoaded).toBe(true)
    })
  })

  describe('game covers', () => {
    it('does not pick any image while the cover is being resolved', () => {
      const fields = coverFields({}, { 'steam:1': true }, 'steam:1', 'Call of Duty', 'https://steam/old.jpg')
      expect(fields).toEqual({ image_url: null, fallback_header_url: null, cover_pending: true })
    })

    it('uses the resolved poster once available, and the platform image when resolution gave nothing', () => {
      const covers = { 'steam:1': { poster: 'https://new/poster.jpg', header: 'https://new/header.jpg', source: 'steamgriddb' } }
      expect(coverFields(covers, {}, 'steam:1', 'Call of Duty').image_url).toBe('https://new/poster.jpg')
      expect(coverFields({}, {}, 'steam:2', 'Other', 'https://steam/other.jpg').image_url).toBe('https://steam/other.jpg')
    })

    it('shows a single image per Steam game: pending first, then the resolved cover', async () => {
      const store = useGameStore()
      const resolve = deferred<any>()
      vi.spyOn(axios, 'post').mockReturnValueOnce(resolve.promise)
      store.steamGames = [{ id: 's1', app_id: 1938090, name: 'Call of Duty', image_url: 'https://steam/old.jpg' }]

      const applying = store.applyCovers([{ key: 'steam:1938090', appid: 1938090, name: 'Call of Duty' }])
      const pendingGame = store.allUnifiedGames.find((g: any) => g.app_id === 1938090)
      expect(pendingGame.cover_pending).toBe(true)
      expect(pendingGame.image_url).toBeNull()

      resolve.resolve({ data: { 'steam:1938090': { poster: 'https://new/poster.jpg', header: null, source: 'steamgriddb' } } })
      await applying

      const resolvedGame = store.allUnifiedGames.find((g: any) => g.app_id === 1938090)
      expect(resolvedGame.cover_pending).toBe(false)
      expect(resolvedGame.image_url).toBe('https://new/poster.jpg')
    })

    it('falls back to the platform image when cover resolution fails', async () => {
      const store = useGameStore()
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(axios, 'post').mockRejectedValueOnce(new Error('offline'))
      store.steamGames = [{ id: 's1', app_id: 10, name: 'Game', image_url: 'https://steam/10.jpg' }]

      await store.applyCovers([{ key: 'steam:10', appid: 10, name: 'Game' }])

      const game = store.allUnifiedGames.find((g: any) => g.app_id === 10)
      expect(game.cover_pending).toBe(false)
      expect(game.image_url).toBe('https://steam/10.jpg')
    })

    it('persists resolved covers so the next launch paints the right artwork immediately', async () => {
      vi.spyOn(axios, 'post').mockResolvedValueOnce({ data: { 'steam:1': { poster: 'https://new/p.jpg', header: null, source: 'steam' } } })
      await useGameStore().applyCovers([{ key: 'steam:1', appid: 1, name: 'A' }])

      setActivePinia(createPinia())
      const relaunched = useGameStore()

      expect(relaunched.covers['steam:1']?.poster).toBe('https://new/p.jpg')
    })

    it('expires the persisted cover cache after its TTL', () => {
      const covers = { 'steam:1': { poster: 'p', header: null, source: 'steam' } }
      saveCoverCache(covers, 1000)

      expect(loadCoverCache(1000 + COVER_CACHE_TTL_MS - 1)).toEqual(covers)
      expect(loadCoverCache(1000 + COVER_CACHE_TTL_MS + 1)).toEqual({})
    })

    it('ignores a corrupted cover cache', () => {
      localStorage.setItem('vext:cover-cache:v3', '{not json')
      expect(loadCoverCache()).toEqual({})
    })

    it('does not persist misses, so they are resolved again at the next launch', () => {
      saveCoverCache({
        'steam:1': { poster: 'p', header: null, source: 'steam' },
        'steam:2': { poster: null, header: null, source: 'none' }
      })
      expect(Object.keys(loadCoverCache())).toEqual(['steam:1'])
    })

    it('drops older caches that could hold stale covers', () => {
      localStorage.setItem('vext:cover-cache:v1', JSON.stringify({ savedAt: Date.now(), covers: {} }))
      localStorage.setItem('vext:cover-cache:v2', JSON.stringify({ savedAt: Date.now(), covers: {} }))
      saveCoverCache({ 'steam:1': { poster: 'p', header: null, source: 'steam' } })
      expect(localStorage.getItem('vext:cover-cache:v1')).toBeNull()
      expect(localStorage.getItem('vext:cover-cache:v2')).toBeNull()
    })

    it('shows the store name of Steam games the desktop scan could not name', () => {
      const store = useGameStore()
      store.steamGames = [
        { app_id: '504230', name: 'Steam Game (504230)' },
        { app_id: '566790', name: 'Steam Game (566790)' },
        { app_id: '346110', name: 'ARK: Survival Evolved' }
      ]
      store.covers = {
        'steam:504230': { poster: 'p', header: 'h', source: 'steam', name: 'Celeste' },
        'steam:566790': { poster: null, header: 'h', source: 'none', name: 'Castle of no Escape 2 OST' },
        'steam:346110': { poster: 'p', header: 'h', source: 'steam', name: 'Something else' }
      }
      const names = store.allUnifiedGames.filter((g: any) => g.platform === 'steam').map((g: any) => g.game_name)
      // Once named, the uninstalled soundtrack is hidden like any other auxiliary app
      expect(names).toEqual(['Celeste', 'ARK: Survival Evolved'])
    })

    it('hides uninstalled apps that neither the scan nor the Steam store can name', () => {
      const store = useGameStore()
      store.steamGames = [
        { app_id: '311212', name: 'Steam Game (311212)' },
        { app_id: '4356080', name: 'Steam Game (4356080)' },
        { app_id: '999', name: 'Steam Game (999)', installed: true },
        { app_id: '346110', name: 'ARK: Survival Evolved' }
      ]
      store.covers = { 'steam:311212': { poster: null, header: null, source: 'none', name: null } }
      const names = store.allUnifiedGames.filter((g: any) => g.platform === 'steam').map((g: any) => g.game_name)
      expect(names).toEqual(['Steam Game (999)', 'ARK: Survival Evolved'])
    })
  })
})
