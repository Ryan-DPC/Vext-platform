import { useAlertStore } from '../stores/alertStore'
import { presenceTracker, runningGames, type RunningGame } from './presenceTracker'

/** Library entry, whatever the platform it comes from. */
export interface LaunchableGame {
  platform?: string
  app_id?: string | number
  app_name?: string
  folder_name?: string
  is_utility?: boolean
}

/** Key of a library entry in the list of running games. */
export function gameRunKey(game: LaunchableGame): string {
  if (game.platform === 'epic' || game.app_name) return `epic:${game.app_name}`
  if (game.platform === 'steam' || game.app_id) return `steam:${game.app_id}`
  return `vext:${game.folder_name}`
}

export const isGameRunning = (game: LaunchableGame): boolean =>
  runningGames.value.some(running => running.key === gameRunKey(game))

/**
 * Running app that prevents `game` from being launched, or null. Only one game runs at a time;
 * utilities (Wallpaper Engine, Blender...) never block a game and can start next to one.
 */
export function findLaunchBlocker(game: LaunchableGame): RunningGame | null {
  const key = gameRunKey(game)
  return runningGames.value.find(running => running.key === key || (!running.utility && !game.is_utility)) ?? null
}

/** Checks the games actually running right now and tells the player when `game` cannot be launched. */
export async function ensureCanLaunch(game: LaunchableGame): Promise<boolean> {
  await presenceTracker.refresh()
  const blocker = findLaunchBlocker(game)
  if (!blocker) return true
  const isSameGame = blocker.key === gameRunKey(game)
  void useAlertStore().showAlert({
    title: isSameGame ? 'Déjà en cours' : 'Un jeu est déjà en cours',
    message: isSameGame
      ? `${blocker.name} est déjà lancé.`
      : `${blocker.name} est en cours. Ferme-le avant de lancer un autre jeu.`,
    type: 'warning'
  })
  return false
}
