import { computed } from 'vue'
import i18n from '../i18n'
import { socketService } from './socket'
import { currentGame } from './presenceTracker'

export interface InviteTarget {
  id: string
  username: string
}

/** True while the current user is playing a game, which is required to invite friends. */
export const canInviteToGame = computed(() => currentGame.value !== null)

/** Builds the direct-message text sent to a friend invited to the current game. */
export function buildGameInviteMessage(gameName: string): string {
  return i18n.global.t('social.invite.message', { game: gameName })
}

/**
 * Sends a game invite to a friend as a direct message.
 * Returns the invited game name, or null when the current user is not in game.
 */
export function sendGameInvite(friend: InviteTarget): string | null {
  const game = currentGame.value
  if (!game || !friend?.id) return null
  socketService.sendChatMessage(String(friend.id), buildGameInviteMessage(game.name))
  return game.name
}
