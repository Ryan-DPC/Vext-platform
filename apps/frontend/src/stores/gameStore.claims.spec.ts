import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('../tauri-adapter', () => ({
  default: { scanSteamGames: vi.fn().mockResolvedValue([]) }
}))

import { useGameStore } from './gameStore'

const warThunder = { id: 'steam_236390', app_id: '236390', name: 'War Thunder', platform: 'steam' }

describe('gameStore free Steam claims', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('shows a free game in the Vext library as soon as it is obtained', () => {
    const store = useGameStore()
    store.claimFreeSteamGame(warThunder)
    const entry = store.allUnifiedGames.find((g: any) => g.app_id === '236390')
    expect(entry).toMatchObject({ platform: 'steam', installed: false })
  })

  it('keeps the claimed game after a Steam rescan that does not list it', async () => {
    useGameStore().claimFreeSteamGame(warThunder)
    setActivePinia(createPinia())
    const store = useGameStore()
    await store.scanSteamGames()
    expect(store.steamGames).toEqual([expect.objectContaining({ app_id: '236390', vext_claimed: true })])
  })

  it('does not duplicate a claimed game', () => {
    const store = useGameStore()
    store.claimFreeSteamGame(warThunder)
    store.claimFreeSteamGame(warThunder)
    expect(store.steamGames).toHaveLength(1)
    expect(JSON.parse(localStorage.getItem('vextClaimedSteamGameItems') || '[]')).toHaveLength(1)
  })
})
