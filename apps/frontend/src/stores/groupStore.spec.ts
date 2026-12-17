import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('../services/socket', () => ({
  socketService: { emit: vi.fn(), on: vi.fn() }
}))

import { useGroupStore, type GroupMessage } from './groupStore'

const GROUP_ID = 'grp-1'
const USER = { id: 'u-1', username: 'Alice#0001' }

const savedImage = (id = 'srv-1'): GroupMessage => ({
  id,
  group_id: GROUP_ID,
  user: USER,
  content: 'GG',
  image_url: 'https://cdn.test/storage/chat/a.png',
  audio_url: null,
  audio_duration_ms: null,
  sticker_id: null,
  created_at: '2026-12-16T10:00:00.000Z'
})

describe('groupStore message deduplication and reconciliation', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('replaces optimistic pending media when WebSocket arrives before HTTP response', () => {
    const store = useGroupStore()
    store.addOptimisticMessage(GROUP_ID, {
      id: 'temp-1',
      group_id: GROUP_ID,
      user: USER,
      content: 'GG',
      image_url: 'blob:local-preview',
      pending: true,
      created_at: '2026-12-16T09:59:59.000Z'
    })

    const saved = savedImage('srv-1')
    store.handleMessageReceived(saved)
    store.reconcileOptimisticMessage(GROUP_ID, 'temp-1', saved)

    expect(store.messages[GROUP_ID]).toEqual([saved])
  })

  it('deduplicates WebSocket delivery after HTTP reconciliation', () => {
    const store = useGroupStore()
    store.addOptimisticMessage(GROUP_ID, {
      id: 'temp-2',
      group_id: GROUP_ID,
      user: USER,
      content: '',
      sticker_id: 'gg',
      pending: true,
      created_at: '2026-12-16T09:59:59.000Z'
    })

    const saved: GroupMessage = {
      id: 'srv-2',
      group_id: GROUP_ID,
      user: USER,
      content: '',
      sticker_id: 'gg',
      created_at: '2026-12-16T10:00:00.000Z'
    }

    store.reconcileOptimisticMessage(GROUP_ID, 'temp-2', saved)
    store.handleMessageReceived(saved)

    expect(store.messages[GROUP_ID]).toEqual([saved])
  })

  it('keeps normal messages from other members distinct', () => {
    const store = useGroupStore()
    const first = savedImage('srv-1')
    const second: GroupMessage = {
      id: 'srv-3',
      group_id: GROUP_ID,
      user: { id: 'u-2', username: 'Bob#0002' },
      content: 'Salut',
      created_at: '2026-12-16T10:01:00.000Z'
    }

    store.handleMessageReceived(first)
    store.handleMessageReceived(second)
    store.handleMessageReceived(second)

    expect(store.messages[GROUP_ID]).toEqual([first, second])
  })
})
