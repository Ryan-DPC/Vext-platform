import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import axios from '../utils/axiosConfig'
import { createPinia, setActivePinia } from 'pinia'
import tauriAPI from '../tauri-adapter'
import { useAlertStore } from '../stores/alertStore'
import { currentGame, presenceTracker, runningGames } from './presenceTracker'
import { ensureCanLaunch, findLaunchBlocker, isGameRunning } from './gameSession'

const POE2 = { platform: 'steam', app_id: '2694490', is_utility: false }
const WALLPAPER_ENGINE = { platform: 'steam', app_id: '431960', is_utility: true }
const HOLLOW_KNIGHT = { platform: 'steam', app_id: '367520', is_utility: false }
const FORTNITE = { platform: 'epic', app_name: 'Fortnite', is_utility: false }

const installedSteam = [
  { app_id: '2694490', name: 'Path of Exile 2', is_utility: false },
  { app_id: '431960', name: 'Wallpaper Engine', is_utility: true }
]

describe('gameSession', () => {
  const steamRunning = vi.spyOn(tauriAPI, 'steamRunningApps')
  const epicRunning = vi.spyOn(tauriAPI, 'epicRunningApps')
  let post: ReturnType<typeof vi.spyOn>

  const run = async (steam: number[], epic: string[] = []) => {
    steamRunning.mockResolvedValue(steam)
    epicRunning.mockResolvedValue(epic)
    await presenceTracker.refresh()
  }

  beforeEach(async () => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    vi.spyOn(tauriAPI, 'scanSteamGames').mockResolvedValue(installedSteam as any)
    vi.spyOn(tauriAPI, 'scanEpicGames').mockResolvedValue([{ app_name: 'Fortnite', name: 'Fortnite' }] as any)
    post = vi.spyOn(axios, 'post').mockResolvedValue({ data: {} }) as any
    steamRunning.mockResolvedValue([])
    epicRunning.mockResolvedValue([])
    presenceTracker.start()
  })

  afterEach(() => {
    presenceTracker.stop()
    vi.useRealTimers()
  })

  it('shows the launched game as running and blocks any other game', async () => {
    await run([2694490])
    expect(currentGame.value?.name).toBe('Path of Exile 2')
    expect(isGameRunning(POE2)).toBe(true)
    expect(isGameRunning(HOLLOW_KNIGHT)).toBe(false)
    expect(findLaunchBlocker(HOLLOW_KNIGHT)?.name).toBe('Path of Exile 2')
    expect(findLaunchBlocker(FORTNITE)?.name).toBe('Path of Exile 2')
    expect(post).toHaveBeenLastCalledWith('/presence', expect.objectContaining({ gameKey: 'steam:2694490' }))
  })

  it('lets a utility start next to a game, and a game next to a utility', async () => {
    await run([2694490])
    expect(findLaunchBlocker(WALLPAPER_ENGINE)).toBeNull()

    await run([431960])
    expect(isGameRunning(WALLPAPER_ENGINE)).toBe(true)
    expect(currentGame.value).toBeNull()
    expect(findLaunchBlocker(POE2)).toBeNull()
    expect(findLaunchBlocker(WALLPAPER_ENGINE)?.name).toBe('Wallpaper Engine')
  })

  it('reports the game, not the utility Steam lists first', async () => {
    await run([431960, 2694490])
    expect(runningGames.value).toHaveLength(2)
    expect(currentGame.value?.name).toBe('Path of Exile 2')
  })

  it('detects Epic games', async () => {
    await run([], ['Fortnite'])
    expect(currentGame.value).toMatchObject({ key: 'epic:Fortnite', platform: 'epic' })
    expect(isGameRunning(FORTNITE)).toBe(true)
  })

  it('checks again before refusing, so a game closed a second ago does not block', async () => {
    await run([2694490])
    expect(await ensureCanLaunch(HOLLOW_KNIGHT)).toBe(false)
    expect(useAlertStore().options.message).toContain('Path of Exile 2')

    steamRunning.mockResolvedValue([])
    expect(await ensureCanLaunch(HOLLOW_KNIGHT)).toBe(true)
    expect(isGameRunning(POE2)).toBe(false)
  })
})
