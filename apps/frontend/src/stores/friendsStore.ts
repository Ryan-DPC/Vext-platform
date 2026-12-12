import { defineStore } from 'pinia'
import axios from 'axios'
import { createInflightDeduper, createRequestSequence } from '../utils/requestCache'

export interface Friend {
    id: string
    username: string
    profile_pic: string
    elo: number
    status: 'online' | 'offline' | 'in-game'
    currentLobby?: string
    currentGame?: string
    platform?: string | null
    details?: string | null
    playingSince?: string | null
    is_bot?: boolean
}

export interface FriendRequest {
    request_id: string
    user_id: string
    username: string
    profile_pic: string
}

const friendsRequests = createInflightDeduper()
const friendsSequence = createRequestSequence()

function normalizeFriends(data: any): Friend[] {
    const list = Array.isArray(data) ? data : (data?.friends || [])
    return list.map((f: any) => ({
        ...f,
        currentGame: f.status === 'in-game' ? (f.current_game || f.currentGame) : undefined,
        playingSince: f.playing_since || null
    }))
}

export const useFriendsStore = defineStore('friends', {
    state: () => ({
        friends: [] as Friend[],
        friendRequests: [] as FriendRequest[],
        isPopupOpen: false,
        selectedFriend: null as Friend | null,
        /** True only during the very first load, when there is no list to show yet. */
        loading: false,
        /** True once the list has been fetched at least once (successfully or not). */
        loaded: false
    }),

    actions: {
        /**
         * Stale-while-revalidate: the current list stays displayed during refreshes,
         * and concurrent calls (layout, popup, pages, polling) share one request.
         * Pass `force` after a mutation so the refresh is never served by an older in-flight request.
         */
        fetchFriends(force = false): Promise<void> {
            const run = async () => {
                const requestId = friendsSequence.next()
                if (!this.loaded) this.loading = true
                try {
                    const response = await axios.get('/friends/list')
                    if (friendsSequence.isLatest(requestId)) this.friends = normalizeFriends(response.data)
                } catch (error) {
                    console.error('Failed to fetch friends:', error)
                } finally {
                    if (friendsSequence.isLatest(requestId)) {
                        this.loaded = true
                        this.loading = false
                    }
                }
            }
            return force ? run() : friendsRequests.run('friends', run)
        },

        /** Clears every cached friend data, e.g. on logout. */
        reset() {
            this.stopPolling()
            friendsRequests.clear()
            this.friends = []
            this.friendRequests = []
            this.selectedFriend = null
            this.isPopupOpen = false
            this.loading = false
            this.loaded = false
        },

        async fetchFriendRequests() {
            try {
                const response = await axios.get('/friends/requests')
                this.friendRequests = Array.isArray(response.data) ? response.data : (response.data.requests || [])
            } catch (error) {
                console.error('Failed to fetch friend requests:', error)
            }
        },

        async sendFriendRequest(username: string) {
            try {
                // First, search for the user by username to get their ID
                const searchResponse = await axios.get(`/users/search?query=${encodeURIComponent(username)}`)

                if (!searchResponse.data.users || searchResponse.data.users.length === 0) {
                    throw new Error('Utilisateur introuvable')
                }

                const targetUser = searchResponse.data.users[0]

                // Then send friend request with the user ID
                const response = await axios.post('/friends/add', { friendId: targetUser.id })
                return response.data
            } catch (error: any) {
                if (error.message === 'Utilisateur introuvable') {
                    throw error
                }
                throw new Error(error.response?.data?.message || 'Failed to send friend request')
            }
        },

        async acceptFriendRequest(requestId: string) {
            try {
                await axios.post('/friends/accept', { requestId })
                await this.fetchFriendRequests()
                await this.fetchFriends(true)
            } catch (error) {
                console.error('Failed to accept friend request:', error)
                throw error
            }
        },

        async rejectFriendRequest(requestId: string) {
            try {
                await axios.post(`/friends/reject/${requestId}`)
                await this.fetchFriendRequests()
            } catch (error) {
                console.error('Failed to reject friend request:', error)
                throw error
            }
        },

        async removeFriend(friendId: string) {
            try {
                await axios.delete(`/friends/${friendId}`)
                await this.fetchFriends(true)
            } catch (error) {
                console.error('Failed to remove friend:', error)
                throw error
            }
        },

        updateFriendStatus(userId: string, status: 'online' | 'offline' | 'in-game', lobbyId?: string, gameName?: string, extra?: { platform?: string; details?: string }) {
            const friend = this.friends.find(f => f.id === userId)
            if (friend) {
                // Un bot ne passe jamais hors ligne ; la présence « en jeu » arrive par l'API
                friend.status = friend.is_bot && status === 'offline' ? 'online' : status
                friend.currentLobby = status === 'in-game' ? lobbyId : undefined
                friend.currentGame = status === 'in-game' ? gameName : undefined
                friend.platform = status === 'in-game' ? extra?.platform ?? null : null
                friend.details = status === 'in-game' ? extra?.details ?? null : null
            } else if (status !== 'offline') {
                // Nouvel ami (ex. bot ajouté) : recharge la liste
                void this.fetchFriends(true)
            }
        },

        /** A friendship was ended (by either user, from any client): drop it right away, then resync. */
        handleFriendRemoved(userIds: string[]) {
            const ids = new Set(userIds.filter(Boolean))
            this.friends = this.friends.filter(f => !ids.has(f.id))
            if (this.selectedFriend && ids.has(this.selectedFriend.id)) {
                this.selectedFriend = null
            }
            void this.fetchFriends(true)
        },

        /** A friend request was rejected (here or on another client): drop it right away, then resync. */
        handleFriendRequestRejected(requestId?: string) {
            if (requestId) {
                this.friendRequests = this.friendRequests.filter(r => r.request_id !== requestId)
            }
            void this.fetchFriendRequests()
        },

        /** Rafraîchit la liste régulièrement (filet de sécurité si un événement WS est perdu). */
        startPolling(intervalMs = 30000) {
            const self = this as any
            if (self._poll) return
            self._poll = setInterval(() => this.fetchFriends(), intervalMs)
        },

        stopPolling() {
            const self = this as any
            if (self._poll) {
                clearInterval(self._poll)
                self._poll = null
            }
        },

        togglePopup() {
            this.isPopupOpen = !this.isPopupOpen
        },

        selectFriend(friend: Friend | null) {
            this.selectedFriend = friend
        }
    }
})
