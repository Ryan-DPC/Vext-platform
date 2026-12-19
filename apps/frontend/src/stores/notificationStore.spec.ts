import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import axios from 'axios'
import { NOTIFICATION_REFRESH_THROTTLE_MS, useNotificationStore, type Notification } from './notificationStore'

vi.mock('axios', () => ({
  default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() }
}))

const mocked = axios as unknown as { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> }

const make = (id: string, read: boolean, timestamp: string): Notification => ({
  id, title: `T${id}`, message: `M${id}`, type: 'info', read, timestamp
})

describe('notificationStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('starts empty: no hard-coded test notification', () => {
    const store = useNotificationStore()
    expect(store.notifications).toEqual([])
    expect(store.unreadCount).toBe(0)
  })

  it('loads the persisted notifications newest first', async () => {
    mocked.get.mockResolvedValue({ data: [make('a', true, '2026-12-10T10:00:00Z'), make('b', false, '2026-12-12T10:00:00Z')] })
    const store = useNotificationStore()
    await store.fetchNotifications()
    expect(mocked.get).toHaveBeenCalledWith('/notifications')
    expect(store.notifications.map((n) => n.id)).toEqual(['b', 'a'])
    expect(store.unreadCount).toBe(1)
  })

  it('mark all as read is saved on the server and survives a reload', async () => {
    const serverRows = [make('a', false, '2026-12-11T10:00:00Z'), make('b', false, '2026-12-12T10:00:00Z')]
    mocked.get.mockImplementation(async () => ({ data: serverRows.map((n) => ({ ...n })) }))
    mocked.post.mockImplementation(async (url: string) => {
      if (url === '/notifications/read-all') serverRows.forEach((n) => { n.read = true })
      return { data: { success: true } }
    })

    const store = useNotificationStore()
    await store.fetchNotifications()
    await store.markAllAsRead()
    expect(mocked.post).toHaveBeenCalledWith('/notifications/read-all')
    expect(store.unreadCount).toBe(0)

    // Simulates an app restart: a fresh store reloads from the server.
    setActivePinia(createPinia())
    const reloaded = useNotificationStore()
    await reloaded.fetchNotifications()
    expect(reloaded.unreadCount).toBe(0)
  })

  it('restores the unread state when the server refuses the update', async () => {
    mocked.get.mockResolvedValue({ data: [make('a', false, '2026-12-12T10:00:00Z')] })
    mocked.post.mockRejectedValue(new Error('offline'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const store = useNotificationStore()
    await store.fetchNotifications()
    await store.markAsRead('a')
    expect(store.unreadCount).toBe(1)
  })

  it('a notification pushed live is added once, even if received twice', () => {
    const store = useNotificationStore()
    const n = make('x', false, '2026-12-12T12:00:00Z')
    store.receive(n)
    store.receive({ ...n })
    expect(store.notifications).toHaveLength(1)
    expect(store.unreadCount).toBe(1)
  })

  it('deletes one notification on the server', async () => {
    mocked.get.mockResolvedValue({ data: [make('a', true, '2026-12-11T10:00:00Z'), make('b', false, '2026-12-12T10:00:00Z')] })
    mocked.delete.mockResolvedValue({ data: { success: true } })
    const store = useNotificationStore()
    await store.fetchNotifications()
    await store.removeNotification('a')
    expect(mocked.delete).toHaveBeenCalledWith('/notifications/a')
    expect(store.notifications.map((n) => n.id)).toEqual(['b'])
  })

  it('deletes all notifications, and restores them if the server fails', async () => {
    mocked.get.mockResolvedValue({ data: [make('a', false, '2026-12-12T10:00:00Z')] })
    const store = useNotificationStore()
    await store.fetchNotifications()

    mocked.delete.mockRejectedValueOnce(new Error('offline'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await store.removeAll()
    expect(store.notifications).toHaveLength(1)

    mocked.delete.mockResolvedValueOnce({ data: { success: true } })
    await store.removeAll()
    expect(mocked.delete).toHaveBeenLastCalledWith('/notifications')
    expect(store.notifications).toEqual([])
  })

  it('clears everything on sign-out', async () => {
    mocked.get.mockResolvedValue({ data: [make('a', false, '2026-12-12T10:00:00Z')] })
    const store = useNotificationStore()
    await store.fetchNotifications()
    store.clear()
    expect(store.notifications).toEqual([])
  })

  describe('background refresh', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-12-19T21:00:00Z'))
      useNotificationStore().clear()
      mocked.get.mockResolvedValue({ data: [make('a', false, '2026-12-19T20:00:00Z')] })
    })

    afterEach(() => {
      useNotificationStore().clear()
      vi.useRealTimers()
    })

    it('throttles refreshes but lets a forced one through', async () => {
      const store = useNotificationStore()
      await store.refresh()
      await store.refresh()
      expect(mocked.get).toHaveBeenCalledTimes(1)

      await store.refresh(true)
      expect(mocked.get).toHaveBeenCalledTimes(2)

      vi.advanceTimersByTime(NOTIFICATION_REFRESH_THROTTLE_MS + 1)
      await store.refresh()
      expect(mocked.get).toHaveBeenCalledTimes(3)
    })

    it('reloads when the popup opens, not when it closes', async () => {
      const store = useNotificationStore()
      store.togglePopup()
      await Promise.resolve()
      expect(mocked.get).toHaveBeenCalledTimes(1)
      store.togglePopup()
      expect(mocked.get).toHaveBeenCalledTimes(1)
    })

    it('reloads on window focus until auto refresh is stopped', async () => {
      const store = useNotificationStore()
      store.startAutoRefresh()
      window.dispatchEvent(new Event('focus'))
      await Promise.resolve()
      expect(mocked.get).toHaveBeenCalledTimes(1)

      vi.advanceTimersByTime(NOTIFICATION_REFRESH_THROTTLE_MS + 1)
      store.stopAutoRefresh()
      window.dispatchEvent(new Event('focus'))
      await Promise.resolve()
      expect(mocked.get).toHaveBeenCalledTimes(1)
    })
  })
})
