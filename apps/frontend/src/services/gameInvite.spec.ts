import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ game: null as null | { key: string; name: string; platform: 'vext' } }))

vi.mock('./socket', () => ({ socketService: { sendChatMessage: vi.fn() } }))
vi.mock('./presenceTracker', async () => {
  const { computed, ref } = await import('vue')
  const source = ref(0)
  return {
    currentGame: computed(() => (source.value, state.game)),
    __bump: () => source.value++
  }
})

import { socketService } from './socket'
import * as tracker from './presenceTracker'
import { canInviteToGame, sendGameInvite } from './gameInvite'

const setGame = (game: typeof state.game) => {
  state.game = game
  ;(tracker as any).__bump()
}

describe('gameInvite', () => {
  beforeEach(() => {
    vi.mocked(socketService.sendChatMessage).mockClear()
    setGame(null)
  })

  it('cannot invite while not in game', () => {
    expect(canInviteToGame.value).toBe(false)
    expect(sendGameInvite({ id: 'u1', username: 'Bob#0001' })).toBeNull()
    expect(socketService.sendChatMessage).not.toHaveBeenCalled()
  })

  it('sends a direct message naming the current game', () => {
    setGame({ key: 'vext:breachline', name: 'Breachline', platform: 'vext' })
    expect(canInviteToGame.value).toBe(true)
    expect(sendGameInvite({ id: 'u1', username: 'Bob#0001' })).toBe('Breachline')
    expect(socketService.sendChatMessage).toHaveBeenCalledWith('u1', expect.stringContaining('Breachline'))
  })
})
