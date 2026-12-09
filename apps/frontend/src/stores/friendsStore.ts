import { defineStore } from 'pinia'
import axios from 'axios'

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

export const useFriendsStore = defineStore('friends', {
    state: () => ({
        friends: [] as Friend[],
        friendRequests: [] as FriendRequest[],
        isPopupOpen: false,
        selectedFriend: null as Friend | null,
        loading: false
    }),

    actions: {
        async fetchFriends() {
            this.loading = true
            try {
                const response = await axios.get('/friends/list')
                const list = Array.isArray(response.data) ? response.data : (response.data.friends || [])
                this.friends = list.map((f: any) => ({
                    ...f,
                    currentGame: f.status === 'in-game' ? (f.current_game || f.currentGame) : undefined,
                    playingSince: f.playing_since || null
                }))
            } catch (error) {
                console.error('Failed to fetch friends:', error)
            } finally {
                this.loading = false
            }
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
                await this.fetchFriends()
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
                await this.fetchFriends()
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
                this.fetchFriends()
            }
        },

        /** A friendship was ended (by either user, from any client): drop it right away, then resync. */
        handleFriendRemoved(userIds: string[]) {
            const ids = new Set(userIds.filter(Boolean))
            this.friends = this.friends.filter(f => !ids.has(f.id))
            if (this.selectedFriend && ids.has(this.selectedFriend.id)) {
                this.selectedFriend = null
            }
            void this.fetchFriends()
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
