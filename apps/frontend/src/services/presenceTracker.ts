import { computed, readonly, shallowRef } from 'vue'
import axios from '../utils/axiosConfig'
import tauriAPI from '../tauri-adapter'

/**
 * Suivi du jeu en cours (Vext, Steam ou Epic Games) pour :
 * - la présence « En jeu » visible par les amis,
 * - le temps de jeu du profil (le serveur compte la durée à chaque heartbeat).
 *
 * Steam et Epic sont détectés même si le jeu a été lancé hors de Vext.
 */

export interface CurrentGame {
  key: string        // "vext:<dossier>" | "steam:<appid>" | "epic:<appname>"
  name: string
  platform: 'vext' | 'steam' | 'epic'
  details?: string
}

export interface RunningGame extends CurrentGame {
  /** Software such as Wallpaper Engine: it may run alongside a game. */
  utility: boolean
}

const POLL_MS = 15_000
const HEARTBEAT_MS = 60_000

let vextGame: RunningGame | null = null
let current: CurrentGame | null = null
let lastSentAt = 0
let timer: ReturnType<typeof setInterval> | null = null
let listenersReady = false
let active = false
const installedApps = new Map<string, { name: string; utility: boolean }>()
const runningGamesState = shallowRef<RunningGame[]>([])

/** Reactive list of every game and utility currently running on this computer. */
export const runningGames = readonly(runningGamesState)

/** Utilities often run all day in the background: they never count as playing. */
const pickCurrent = (running: readonly RunningGame[]): RunningGame | null =>
  running.find(game => !game.utility) ?? null

/** Reactive view of the game the current user is playing (null when not in game). */
export const currentGame = computed<CurrentGame | null>(() => pickCurrent(runningGamesState.value))

/** Clé de comparaison : un changement de jeu ou de détails déclenche un envoi immédiat. */
export const presenceKey = (g: CurrentGame | null) => (g ? `${g.key}|${g.details || ''}` : 'online')

type ThirdPartyPlatform = 'steam' | 'epic'

async function loadInstalledApps(platform: ThirdPartyPlatform) {
  if (platform === 'steam') {
    for (const g of (await tauriAPI.scanSteamGames()) || []) {
      installedApps.set(`steam:${g.app_id}`, { name: g.name, utility: !!g.is_utility })
    }
    return
  }
  for (const g of (await tauriAPI.scanEpicGames()) || []) {
    installedApps.set(`epic:${g.app_name}`, { name: g.name, utility: !!g.is_utility })
  }
}

async function describeApp(platform: ThirdPartyPlatform, id: string): Promise<RunningGame> {
  const key = `${platform}:${id}`
  if (!installedApps.has(key)) {
    try {
      await loadInstalledApps(platform)
    } catch { /* scan indisponible */ }
  }
  const app = installedApps.get(key)
  const fallbackName = platform === 'steam' ? `Jeu Steam ${id}` : 'Jeu Epic Games'
  return { key, name: app?.name || fallbackName, platform, utility: app?.utility ?? false }
}

async function detect(): Promise<RunningGame[]> {
  const [steamIds, epicIds] = await Promise.all([tauriAPI.steamRunningApps(), tauriAPI.epicRunningApps()])
  const thirdParty: RunningGame[] = []
  for (const id of steamIds) thirdParty.push(await describeApp('steam', String(id)))
  for (const id of epicIds) thirdParty.push(await describeApp('epic', id))
  return vextGame ? [vextGame, ...thirdParty] : thirdParty
}

async function send(game: CurrentGame | null) {
  if (!active) return
  lastSentAt = Date.now()
  try {
    await axios.post('/presence', game
      ? { status: 'in-game', gameName: game.name, gameKey: game.key, platform: game.platform, details: game.details }
      : { status: 'online' })
  } catch (e) {
    console.warn('[presence] envoi impossible', e)
  }
}

async function tick(force = false) {
  if (!active) return
  const running = await detect()
  if (!active) return
  const game = pickCurrent(running)
  const changed = presenceKey(game) !== presenceKey(current)
  current = game
  runningGamesState.value = running
  // Envoi si changement, ou heartbeat périodique pendant une partie (compte le temps de jeu)
  if (changed || force || (game && Date.now() - lastSentAt >= HEARTBEAT_MS - 2000)) {
    await send(game)
  }
}

function initListeners() {
  if (listenersReady || !(window as any).__TAURI_INTERNALS__) return
  listenersReady = true
  tauriAPI.onGameStatus((p: any) => {
    if (p?.status === 'running') {
      const folder = p.folderName || p.gameName
      vextGame = { key: `vext:${folder}`, name: p.gameName || folder, platform: 'vext', utility: false }
      tick()
    } else if (p?.status === 'stopped') {
      vextGame = null
      tick()
    }
  })
  // Coming back to Vext usually means the game was just closed or left: update the display right away
  window.addEventListener('focus', () => { void tick() })
  tauriAPI.onGameExited(() => {
    vextGame = null
    tick()
  })
  // Rich presence envoyée par le jeu (ex. « Round 2 • 1-0 »)
  tauriAPI.onGamePresence?.((p: any) => {
    if (!vextGame) return
    vextGame = { ...vextGame, details: p?.details || p?.state || undefined }
    tick()
  })
}

export const presenceTracker = {
  /** Démarre le suivi (après connexion). */
  start() {
    active = true
    initListeners()
    if (timer) return
    tick(true)
    timer = setInterval(() => tick(), POLL_MS)
  },
  /** Arrête le suivi (déconnexion). */
  stop() {
    active = false
    if (timer) clearInterval(timer)
    timer = null
    current = null
    runningGamesState.value = []
    vextGame = null
  },
  /** Checks the running games now instead of waiting for the next poll. */
  refresh(): Promise<void> {
    return tick()
  },
  get current() {
    return current
  }
}
