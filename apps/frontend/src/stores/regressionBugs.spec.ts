import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import axios from 'axios'
import tauriAPI from '../tauri-adapter'
import { NativeSocketService } from '../services/native-socket'
import { socketService } from '../services/socket'
import { presenceTracker } from '../services/presenceTracker'
import { useFriendsStore } from './friendsStore'
import { useUserStore } from './userStore'
import { useSteamPurchaseStore } from './steamPurchaseStore'
import { useMarketplaceStore } from './marketplaceStore'
import { useAlertStore } from './alertStore'
import { useToastStore } from './toastStore'
import { useLobbyStore } from './lobbyStore'
import { useThemeStore } from './themeStore'
import { useUpdaterStore } from './updaterStore'
import { useDownloadStore } from './downloadStore'

vi.mock('../router', () => ({
  default: {
    currentRoute: { value: { name: 'home', params: {} } },
    push: vi.fn()
  }
}))

describe('VEXT regression bug suite', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    presenceTracker.stop()
    useFriendsStore().stopPolling()
    useSteamPurchaseStore().stopPolling()
    socketService.disconnect()
    vi.useRealTimers()
  })

  it('stops friendsStore and steamPurchaseStore polling cleanly on stopPolling() and userStore.logout()', async () => {
    vi.useFakeTimers()
    const getSpy = vi.spyOn(axios, 'get').mockResolvedValue({ data: { friends: [], status: 'pending' } })

    const friendsStore = useFriendsStore()
    const steamPurchaseStore = useSteamPurchaseStore()
    const userStore = useUserStore()
    userStore.isAuthenticated = true
    localStorage.setItem('token', 'tok-123')
    sessionStorage.setItem('token', 'tok-123')

    const stopFriendsSpy = vi.spyOn(friendsStore, 'stopPolling')
    const stopSteamSpy = vi.spyOn(steamPurchaseStore, 'stopPolling')

    friendsStore.startPolling(1000)
    await vi.advanceTimersByTimeAsync(1100)
    expect(getSpy).toHaveBeenCalledTimes(1)

    userStore.logout()
    expect(stopFriendsSpy).toHaveBeenCalledTimes(1)
    expect(stopSteamSpy).toHaveBeenCalledTimes(1)
    expect(userStore.isAuthenticated).toBe(false)
    expect(localStorage.getItem('token')).toBeNull()
    expect(sessionStorage.getItem('token')).toBeNull()

    await vi.advanceTimersByTimeAsync(5000)
    expect(getSpy).toHaveBeenCalledTimes(1)
  })

  it('isolates throwing listeners in NativeSocketService.emitLocal and scopes off(event, cb)', () => {
    const svc = new NativeSocketService('ws://localhost:9999/ws')
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const received: unknown[] = []

    const badListener = () => {
      throw new Error('boom')
    }
    const goodListener = (data: unknown) => {
      received.push(data)
    }

    svc.on('sample', badListener)
    svc.on('sample', goodListener)
    ;(svc as any).emitLocal('sample', { ok: true })

    expect(received).toEqual([{ ok: true }])
    expect(errSpy).toHaveBeenCalled()

    svc.off('sample', badListener)
    ;(svc as any).emitLocal('sample', { ok: 2 })
    expect(received).toEqual([{ ok: true }, { ok: 2 }])
  })

  it('resolves buyUsedGame cleanly even without data.game and preserves other socketService listeners', async () => {
    const sockets: any[] = []
    class MockWebSocket {
      static CONNECTING = 0
      static OPEN = 1
      readyState = MockWebSocket.OPEN
      sent: string[] = []
      onopen: (() => void) | null = null
      onmessage: ((e: { data: string }) => void) | null = null
      onerror: ((e: unknown) => void) | null = null
      onclose: ((e: { code: number }) => void) | null = null
      constructor(_url: string) {
        sockets.push(this)
      }
      send(data: string) {
        this.sent.push(data)
      }
      close() {
        this.readyState = 3
      }
    }
    vi.stubGlobal('WebSocket', MockWebSocket as any)
    const axiosGetSpy = vi.spyOn(axios, 'get').mockResolvedValue({ data: [] })

    try {
      socketService.connect('jwt-token')
      const rawWs = sockets[0]
      rawWs.onopen?.()

      const extraObserver = vi.fn()
      socketService.on('transaction:success', extraObserver)

      const marketplaceStore = useMarketplaceStore()
      const buyPromise = marketplaceStore.buyUsedGame('tok-used-1', 'seller-1')

      expect(rawWs.sent.some((m: string) => m.includes('transaction:purchase'))).toBe(true)

      rawWs.onmessage?.({ data: JSON.stringify({ type: 'transaction:success', data: { newBalance: 42 } }) })

      await expect(buyPromise).resolves.toEqual({ newBalance: 42 })
      expect(extraObserver).toHaveBeenCalledTimes(1)
      expect(axiosGetSpy).toHaveBeenCalledWith('/game-ownership/marketplace?')

      // Ensure extraObserver remains registered after marketplaceStore cleanup
      rawWs.onmessage?.({ data: JSON.stringify({ type: 'transaction:success', data: { newBalance: 50 } }) })
      expect(extraObserver).toHaveBeenCalledTimes(2)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('resolves previous alertStore promise as false before opening a replacement prompt', async () => {
    const alertStore = useAlertStore()
    const p1 = alertStore.showConfirm({ title: 'First', message: 'Confirm?' })
    const p2 = alertStore.showAlert({ title: 'Second', message: 'Info' })

    await expect(p1).resolves.toBe(false)
    alertStore.handleConfirm()
    await expect(p2).resolves.toBe(true)
  })

  it('generates distinct toast IDs even when multiple toasts are added in the same millisecond', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const toastStore = useToastStore()

    toastStore.success('One')
    toastStore.error('Two')
    toastStore.info('Three')

    const ids = toastStore.toasts.map((t) => t.id)
    expect(ids).toHaveLength(3)
    expect(new Set(ids).size).toBe(3)
  })

  it('checks authenticated userStore user ID in lobbyStore.isHost instead of assuming players[0]', () => {
    const userStore = useUserStore()
    const lobbyStore = useLobbyStore()

    userStore.user = { id: 'user-2', username: 'GuestUser' }
    lobbyStore.setLobby({
      id: 'LOBBY1',
      gameId: 'g1',
      gameName: 'Chess',
      hostId: 'user-1',
      players: [
        { userId: 'user-1', username: 'HostUser', profile_pic: '', isHost: true },
        { userId: 'user-2', username: 'GuestUser', profile_pic: '', isHost: false }
      ],
      maxPlayers: 2,
      createdAt: new Date().toISOString()
    })
    expect(lobbyStore.isHost).toBe(false)

    userStore.user = { id: 'user-1', username: 'HostUser' }
    lobbyStore.currentLobby!.players.reverse()
    expect(lobbyStore.isHost).toBe(true)
  })

  it('recovers safely when localStorage vext_plugins contains corrupt JSON in themeStore', () => {
    localStorage.setItem('vext_plugins', '{not valid json')
    const themeStore = useThemeStore()
    expect(themeStore.plugins).toEqual([])
  })

  it('guards updaterStore against duplicate init, concurrent checking, and opens modal on startUpdate', async () => {
    let progressCbCount = 0
    vi.spyOn(tauriAPI, 'onUpdateProgress').mockImplementation(() => {
      progressCbCount++
    })

    const callbacks: { resolveCheck: ((v: any) => void) | null; progressHandler: ((d: any) => void) | null } = {
      resolveCheck: null,
      progressHandler: null
    }
    const checkSpy = vi.spyOn(tauriAPI, 'checkForUpdate').mockImplementation(
      () => new Promise((resolve) => {
        callbacks.resolveCheck = resolve
      })
    )
    vi.spyOn(tauriAPI, 'downloadAndInstallUpdate').mockResolvedValue(undefined)

    const updaterStore = useUpdaterStore()
    updaterStore.init()
    updaterStore.init()
    expect(progressCbCount).toBe(1)

    const p1 = updaterStore.checkForUpdates()
    const p2 = updaterStore.checkForUpdates()
    expect(checkSpy).toHaveBeenCalledTimes(1)

    callbacks.resolveCheck?.({ version: '9.9.9', notes: 'notes', date: '2026-01-01' })
    await Promise.all([p1, p2])
    expect(updaterStore.status).toBe('available')

    updaterStore.isModalOpen = false
    await updaterStore.startUpdate()
    expect(updaterStore.isModalOpen).toBe(true)
  })

  it('keeps En pause text while paused during install progress events and tracks cancelledIds independently', () => {
    const handlers: { progress: ((d: any) => void) | null } = { progress: null }
    vi.spyOn(tauriAPI, 'onInstallProgress').mockImplementation((cb: any) => {
      handlers.progress = cb
    })
    vi.spyOn(tauriAPI, 'onInstallComplete').mockImplementation(() => {})
    vi.spyOn(tauriAPI, 'cancelInstall').mockResolvedValue(undefined)

    const downloadStore = useDownloadStore()
    downloadStore.initListeners()

    downloadStore.active = {
      id: 'game-a',
      name: 'Game A',
      platform: 'vext',
      folderName: 'game-a',
      progress: 10,
      speed: '5 Mo/s',
      downloaded: '',
      total: '',
      eta: '',
      type: 'download',
      statusText: '5 Mo/s'
    }

    downloadStore.togglePause()
    expect(downloadStore.isPaused).toBe(true)
    expect(downloadStore.active.statusText).toBe('En pause')

    handlers.progress?.({ gameId: 'game-a', progress: 25, speed: '8 Mo/s', type: 'download' })
    expect(downloadStore.active?.statusText).toBe('En pause')

    downloadStore.cancelActive()
    expect(downloadStore.active).toBeNull()
    expect(downloadStore.history[0]).toMatchObject({ id: 'game-a', status: 'cancelled' })
  })

  it('stops sending presence heartbeats once presenceTracker.stop() is called', async () => {
    vi.useFakeTimers()
    vi.spyOn(tauriAPI, 'steamRunningApp').mockResolvedValue(0)
    const postSpy = vi.spyOn(axios, 'post').mockResolvedValue({ data: {} })

    presenceTracker.start()
    await Promise.resolve()
    await Promise.resolve()
    const callsWhileActive = postSpy.mock.calls.length
    expect(callsWhileActive).toBe(1)

    presenceTracker.stop()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(postSpy).toHaveBeenCalledTimes(callsWhileActive)
  })

  it('navigates cleanly between Login and ForgotPassword via RouterLink clicks', async () => {
    const { mount, flushPromises } = await import('@vue/test-utils')
    const { createRouter, createMemoryHistory, RouterView } = await import('vue-router')
    const { defineComponent } = await import('vue')
    const LoginView = (await import('../views/Login.vue')).default
    const ForgotPasswordView = (await import('../views/ForgotPassword.vue')).default

    const testRouter = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/login', name: 'login', component: LoginView },
        { path: '/forgot-password', name: 'forgot-password', component: ForgotPasswordView },
        { path: '/register', name: 'register', component: defineComponent({ template: '<div>Register</div>' }) }
      ]
    })

    await testRouter.push('/login')
    await testRouter.isReady()

    const Host = defineComponent({
      components: { RouterView },
      template: '<RouterView />'
    })
    const wrapper = mount(Host, {
      global: { plugins: [testRouter] }
    })

    expect(wrapper.find('form').exists()).toBe(true)
    expect(wrapper.text()).toContain('Welcome Back')

    await wrapper.find('a.forgot-password').trigger('click')
    await flushPromises()
    expect(testRouter.currentRoute.value.path).toBe('/forgot-password')
    expect(wrapper.text()).toContain('Mot de passe oublié')

    await wrapper.find('a.link').trigger('click')
    await flushPromises()
    expect(testRouter.currentRoute.value.path).toBe('/login')
    expect(wrapper.text()).toContain('Welcome Back')
  })
})
