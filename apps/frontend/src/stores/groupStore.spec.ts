import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('../services/socket', () => ({
  socketService: {
    emit: vi.fn(),
    on: vi.fn(),
    sendGroupTyping: vi.fn(),
    sendGroupStopTyping: vi.fn()
  }
}))

import { socketService } from '../services/socket'
import { useGroupStore, type Group, type GroupMessage } from './groupStore'
import { useUserStore } from './userStore'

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

const makeGroup = (overrides: Partial<Group> = {}): Group => ({
  id: GROUP_ID,
  name: 'Alpha Squad',
  owner_id: 'u-1',
  members: [
    { id: 'u-1', username: 'Alice#0001', status: 'online', current_game: null, is_online: true },
    { id: 'u-2', username: 'Bob#0002', status: 'offline', current_game: null, is_online: false }
  ],
  created_at: '2026-12-16T09:00:00.000Z',
  updated_at: '2026-12-16T09:00:00.000Z',
  ...overrides
})

describe('groupStore message deduplication and reconciliation', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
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

describe('groupStore real-time lifecycle and typing indicators', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    const userStore = useUserStore()
    userStore.user = { id: 'u-1', username: 'Alice#0001' }
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('upserts groups on group:member-joined for new invites and existing groups', () => {
    const store = useGroupStore()
    const initial = makeGroup()
    store.handleMemberJoined({ groupId: GROUP_ID, memberId: 'u-1', group: initial })
    expect(store.myGroups).toHaveLength(1)

    const withThird = makeGroup({
      members: [
        ...initial.members,
        { id: 'u-3', username: 'Charlie#0003', status: 'online', current_game: null, is_online: true }
      ]
    })
    store.handleMemberJoined({ groupId: GROUP_ID, memberId: 'u-3', group: withThird })
    expect(store.myGroups).toHaveLength(1)
    expect(store.myGroups[0]?.members).toHaveLength(3)
  })

  it('updates members when another user leaves and removes group when current user leaves from another device', () => {
    const store = useGroupStore()
    store.myGroups = [makeGroup()]
    store.activeGroupId = GROUP_ID
    store.handleUserTyping({ groupId: GROUP_ID, userId: 'u-2', username: 'Bob#0002' })
    expect(store.activeTypingUsers).toHaveLength(1)

    const updated = makeGroup({
      members: [{ id: 'u-1', username: 'Alice#0001', status: 'online', current_game: null, is_online: true }]
    })
    store.handleMemberLeft({ groupId: GROUP_ID, userId: 'u-2', group: updated })
    expect(store.myGroups[0]?.members).toHaveLength(1)
    expect(store.activeTypingUsers).toEqual([])

    store.handleMemberLeft({ groupId: GROUP_ID, userId: 'u-1', group: updated })
    expect(socketService.emit).toHaveBeenCalledWith('group:leave', { groupId: GROUP_ID })
    expect(store.myGroups).toEqual([])
    expect(store.activeGroupId).toBeNull()
  })

  it('removes group, messages, and clears activeGroupId on group:deleted', () => {
    const store = useGroupStore()
    store.myGroups = [makeGroup()]
    store.activeGroupId = GROUP_ID
    store.messages[GROUP_ID] = [savedImage('m-1')]
    store.handleUserTyping({ groupId: GROUP_ID, userId: 'u-2', username: 'Bob#0002' })

    store.handleGroupDeleted({ groupId: GROUP_ID })

    expect(socketService.emit).toHaveBeenCalledWith('group:leave', { groupId: GROUP_ID })
    expect(store.myGroups).toEqual([])
    expect(store.messages[GROUP_ID]).toBeUndefined()
    expect(store.typingByGroup[GROUP_ID]).toBeUndefined()
    expect(store.activeGroupId).toBeNull()
  })

  it('ignores self typing, expires remote typing after 3.5s, and clears typing when a message arrives', () => {
    vi.useFakeTimers()
    const store = useGroupStore()
    store.activeGroupId = GROUP_ID

    store.handleUserTyping({ groupId: GROUP_ID, userId: 'u-1', username: 'Alice#0001' })
    expect(store.activeTypingUsers).toEqual([])

    store.handleUserTyping({ groupId: GROUP_ID, userId: 'u-2', username: 'Bob#0002' })
    expect(store.activeTypingUsers).toEqual([{ userId: 'u-2', username: 'Bob#0002' }])

    vi.advanceTimersByTime(3600)
    expect(store.activeTypingUsers).toEqual([])

    store.handleUserTyping({ groupId: GROUP_ID, userId: 'u-3', username: 'Charlie#0003' })
    expect(store.activeTypingUsers).toHaveLength(1)

    store.handleMessageReceived({
      id: 'srv-msg-1',
      group_id: GROUP_ID,
      user: { id: 'u-3', username: 'Charlie#0003' },
      content: 'Hello!',
      created_at: '2026-12-16T10:02:00.000Z'
    })
    expect(store.activeTypingUsers).toEqual([])
  })

  it('updates member online / in-game status across groups', () => {
    const store = useGroupStore()
    store.myGroups = [makeGroup()]

    store.updateMemberStatus('u-2', 'in-game', 'Valorant')
    expect(store.myGroups[0]?.members[1]).toMatchObject({
      status: 'in-game',
      is_online: true,
      current_game: 'Valorant'
    })

    store.updateMemberStatus('u-2', 'offline')
    expect(store.myGroups[0]?.members[1]).toMatchObject({
      status: 'offline',
      is_online: false,
      current_game: null
    })
  })
})
