import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useDownloadStore } from './downloadStore'
import tauriAPI from '../tauri-adapter'

vi.mock('../tauri-adapter', () => ({
  default: {
    cancelInstall: vi.fn().mockResolvedValue(undefined),
    uninstallSteamGame: vi.fn().mockResolvedValue('ok'),
    installGame: vi.fn().mockResolvedValue(undefined),
    installSteamGame: vi.fn().mockResolvedValue('ok'),
    steamInstallProgress: vi.fn().mockResolvedValue({ state: 'installed', progress: 100, downloaded: 0, total: 0 }),
    openSteamClient: vi.fn().mockResolvedValue('ok'),
    onInstallProgress: vi.fn(),
    onInstallComplete: vi.fn()
  }
}))

const steamGames: any[] = []
vi.mock('./gameStore', () => ({
  useGameStore: () => ({ myGames: [], steamGames, fetchMyGames: vi.fn().mockResolvedValue(undefined), scanSteamGames: vi.fn() })
}))

vi.mock('../utils/vextGameUpdates', () => ({
  vextUpdates: {},
  checkVextUpdate: vi.fn().mockResolvedValue(undefined)
}))

describe('downloadStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    vi.clearAllMocks()
  })

  it('ajoute les jeux en file FIFO et évite les doublons', () => {
    const store = useDownloadStore()

    expect(store.enqueue({ id: 'cod-bo3', name: 'Black Ops III', platform: 'steam', appId: '311210' }, false)).toBe(true)
    expect(store.enqueue({ id: 'breachline', name: 'Breachline', platform: 'vext' }, false)).toBe(true)
    expect(store.enqueue({ id: 'cod-bo3', name: 'Black Ops III', platform: 'steam', appId: '311210' }, false)).toBe(false)

    expect(store.queue).toHaveLength(2)
    expect(store.isQueued('cod-bo3')).toBe(true)
    expect(store.queuePosition('cod-bo3')).toBe(1)
    expect(store.queuePosition('breachline')).toBe(2)
  })

  it('retire un jeu de la file et met à jour les positions', () => {
    const store = useDownloadStore()
    store.enqueue({ id: 'a', name: 'Game A', platform: 'vext' }, false)
    store.enqueue({ id: 'b', name: 'Game B', platform: 'steam', appId: '123' }, false)

    store.removeFromQueue('a')
    expect(store.isQueued('a')).toBe(false)
    expect(store.queuePosition('b')).toBe(1)
  })

  it('met en pause et reprend le téléchargement actif', () => {
    const store = useDownloadStore()
    store.active = {
      id: 'breachline',
      name: 'Breachline',
      platform: 'vext',
      progress: 40,
      speed: '10 Mo/s',
      downloaded: '400 Mo',
      total: '1 Go',
      eta: '1m',
      type: 'download',
      statusText: '10 Mo/s'
    }

    store.togglePause()
    expect(store.isPaused).toBe(true)
    expect(store.active?.statusText).toBe('En pause')

    store.togglePause()
    expect(store.isPaused).toBe(false)
    expect(store.active?.statusText).toBe('10 Mo/s')
  })

  it('annule un téléchargement Vext, appelle cancelInstall et enregistre dans l’historique', () => {
    const store = useDownloadStore()
    store.active = {
      id: 'breachline',
      name: 'Breachline',
      platform: 'vext',
      progress: 25,
      speed: '5 Mo/s',
      downloaded: '250 Mo',
      total: '1 Go',
      eta: '2m',
      type: 'download',
      statusText: '5 Mo/s'
    }

    store.cancelActive()
    expect(tauriAPI.cancelInstall).toHaveBeenCalledTimes(1)
    expect(store.active).toBeNull()
    expect(store.isPaused).toBe(false)
    expect(store.history).toHaveLength(1)
    expect(store.history[0]?.status).toBe('cancelled')
  })

  it('annule un téléchargement Steam et appelle uninstallSteamGame', () => {
    const store = useDownloadStore()
    store.active = {
      id: '346110',
      name: 'ARK: Survival Evolved',
      platform: 'steam',
      appId: '346110',
      progress: 12,
      speed: '',
      downloaded: '10 Go',
      total: '86 Go',
      eta: '',
      type: 'download',
      statusText: 'Téléchargement…'
    }

    store.cancelActive()
    expect(tauriAPI.uninstallSteamGame).toHaveBeenCalledWith('346110')
    expect(store.active).toBeNull()
    expect(store.history[0]).toMatchObject({ id: '346110', status: 'cancelled' })

    store.clearHistory()
    expect(store.history).toHaveLength(0)
  })

  it('hides the widget once the download is finished instead of showing 0 %', async () => {
    const store = useDownloadStore()
    store.enqueue({ id: 'breachline', name: 'Breachline: Overclock', platform: 'vext' })
    expect(store.hasActivity).toBe(true)

    await vi.waitFor(() => expect(store.active).toBeNull(), { timeout: 3000 })
    expect(store.history[0]).toMatchObject({ id: 'breachline', status: 'completed' })
    expect(store.hasActivity).toBe(false)
  })

  it('reports the real progress of the running download, clamped to 0..100', () => {
    const store = useDownloadStore()
    expect(store.activeProgress).toBe(0)
    store.active = {
      id: 'g', name: 'G', platform: 'vext', progress: 42.6, speed: '', downloaded: '', total: '', eta: '', type: 'download', statusText: ''
    }
    expect(store.activeProgress).toBe(43)
    store.active.progress = 140
    expect(store.activeProgress).toBe(100)
  })

  describe('free Steam game obtained in Vext', () => {
    const idle = { state: 'downloading', progress: 0, downloaded: 0, total: 0 }

    beforeEach(() => {
      vi.useFakeTimers()
      steamGames.splice(0, steamGames.length, { app_id: '236390', name: 'War Thunder', vext_claimed: true })
    })

    afterEach(() => {
      vi.useRealTimers()
      steamGames.splice(0)
    })

    it('installs silently, then asks Steam for the free licence only when Steam does not download', async () => {
      vi.mocked(tauriAPI.steamInstallProgress).mockResolvedValue(idle)
      const store = useDownloadStore()
      store.enqueue({ id: '236390', name: 'War Thunder', platform: 'steam', appId: '236390' })

      await vi.advanceTimersByTimeAsync(60_000)
      expect(tauriAPI.installSteamGame).toHaveBeenCalledWith('236390', 'War Thunder', undefined)
      expect(tauriAPI.openSteamClient).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(40_000)
      expect(tauriAPI.openSteamClient).toHaveBeenCalledWith('236390', 'install')
      expect(tauriAPI.openSteamClient).toHaveBeenCalledTimes(1)

      vi.mocked(tauriAPI.steamInstallProgress).mockResolvedValue({ state: 'installed', progress: 100, downloaded: 0, total: 0 })
      await vi.advanceTimersByTimeAsync(4_000)
      expect(store.active).toBeNull()
    })

    it('never opens Steam when the silent install starts downloading', async () => {
      vi.mocked(tauriAPI.steamInstallProgress).mockResolvedValue({ state: 'downloading', progress: 10, downloaded: 1, total: 10 })
      const store = useDownloadStore()
      store.enqueue({ id: '236390', name: 'War Thunder', platform: 'steam', appId: '236390' })
      await vi.advanceTimersByTimeAsync(200_000)
      expect(tauriAPI.openSteamClient).not.toHaveBeenCalled()
      store.cancelActive()
    })
  })
})
