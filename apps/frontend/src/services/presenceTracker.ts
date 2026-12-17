import { readonly, shallowRef } from 'vue'
import axios from '../utils/axiosConfig'
import tauriAPI from '../tauri-adapter'

/**
 * Suivi du jeu en cours (Vext ou Steam) pour :
 * - la présence « En jeu » visible par les amis,
 * - le temps de jeu du profil (le serveur compte la durée à chaque heartbeat).
 *
 * Steam est détecté même si le jeu a été lancé hors de Vext (clé de registre RunningAppID).
 */

export interface CurrentGame {
  key: string        // "vext:<dossier>" | "steam:<appid>"
  name: string
  platform: 'vext' | 'steam'
  details?: string
}

const POLL_MS = 15_000
const HEARTBEAT_MS = 60_000

let vextGame: CurrentGame | null = null
let current: CurrentGame | null = null
let lastSentAt = 0
let timer: ReturnType<typeof setInterval> | null = null
let listenersReady = false
let active = false
const steamNames = new Map<string, string>()
const currentGameState = shallowRef<CurrentGame | null>(null)

/** Reactive view of the game the current user is playing (null when not in game). */
export const currentGame = readonly(currentGameState)

/** Clé de comparaison : un changement de jeu ou de détails déclenche un envoi immédiat. */
export const presenceKey = (g: CurrentGame | null) => (g ? `${g.key}|${g.details || ''}` : 'online')

async function steamName(appId: string): Promise<string> {
  if (steamNames.has(appId)) return steamNames.get(appId)!
  try {
    const games = await tauriAPI.scanSteamGames()
    for (const g of games || []) steamNames.set(String(g.app_id), g.name)
  } catch { /* scan indisponible */ }
  return steamNames.get(appId) || `Jeu Steam ${appId}`
}

async function detect(): Promise<CurrentGame | null> {
  if (vextGame) return vextGame
  try {
    const appId = await tauriAPI.steamRunningApp()
    if (appId && appId > 0) {
      const id = String(appId)
      return { key: `steam:${id}`, name: await steamName(id), platform: 'steam' }
    }
  } catch { /* hors Tauri */ }
  return null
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
  const game = await detect()
  if (!active) return
  const changed = presenceKey(game) !== presenceKey(current)
  current = game
  currentGameState.value = game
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
      vextGame = { key: `vext:${folder}`, name: p.gameName || folder, platform: 'vext' }
      tick()
    } else if (p?.status === 'stopped') {
      vextGame = null
      tick()
    }
  })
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
    currentGameState.value = null
    vextGame = null
  },
  get current() {
    return current
  }
}
