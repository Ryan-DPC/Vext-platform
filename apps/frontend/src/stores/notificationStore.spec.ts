import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import axios from 'axios'
import { useNotificationStore, type Notification } from './notificationStore'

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
})
