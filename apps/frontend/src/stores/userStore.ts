import { defineStore } from 'pinia'
import axios from 'axios'
import { socketService } from '../services/socket'
import { getApiUrl } from '../utils/url'
import { useFriendsStore } from './friendsStore'
import { useSteamPurchaseStore } from './steamPurchaseStore'

function sanitizeUser(user: any) {
    if (user && user.profile_pic) {
        // Replace localhost:3001 with the correct API URL
        user.profile_pic = user.profile_pic.replace('http://localhost:3001', getApiUrl());
    }
    return user;
}

export const useUserStore = defineStore('user', {
    state: () => ({
        user: null as any,
        isAuthenticated: false,
        isLoading: false,
        friendRequests: [] as any[],
        friends: [] as any[]
    }),
    actions: {
        async fetchProfile() {
            this.isLoading = true
            try {
                const response = await axios.get('/users/me')

                // Elysia returns the user object directly for /users/me, 
                // whereas Express might have returned { success: true, user: ... }
                // We check for both structures to support both legacy and new backend.
                const userData = response.data.user || response.data;

                if (userData && userData.username) {
                    this.user = sanitizeUser(userData)
                    this.isAuthenticated = true
                } else {
                    this.isAuthenticated = false
                    this.user = null
                }
            } catch (error) {
                console.error('Failed to fetch profile:', error)
                this.isAuthenticated = false
                this.user = null
                throw error
            } finally {
                this.isLoading = false
            }
        },
        async updateProfile(data: any) {
            this.isLoading = true
            try {
                const response = await axios.put('/users/me', data)
                if (response.data && response.data.user) {
                    this.user = sanitizeUser(response.data.user)
                    return response.data
                }
            } catch (error) {
                console.error('Failed to update profile:', error)
                throw error
            } finally {
                this.isLoading = false
            }
        },
        async login(identifier: string, password: string, remember: boolean = false) {
            this.isLoading = true
            try {
                const response = await axios.post('/auth/login', { username: identifier, password })
                if (response.data && response.data.token) {
                    const token = response.data.token

                    if (remember) {
                        localStorage.setItem('token', token)
                        sessionStorage.removeItem('token')
                    } else {
                        sessionStorage.setItem('token', token)
                        localStorage.removeItem('token')
                    }

                    this.isAuthenticated = true

                    // Fetch user profile
                    await this.fetchProfile()

                    // Connect WebSocket after successful login
                    console.log('🔌 Connecting to WebSocket...')
                    socketService.connect(token)
                }
            } catch (error) {
                console.error('Login failed:', error)
                throw error
            } finally {
                this.isLoading = false
            }
        },
        async verifyCode(email: string, code: string, remember: boolean = true) {
            this.isLoading = true
            try {
                const response = await axios.post('/auth/verify-code', { email, code })
                if (response.data && response.data.token) {
                    const token = response.data.token

                    if (remember) {
                        localStorage.setItem('token', token)
                        sessionStorage.removeItem('token')
                    } else {
                        sessionStorage.setItem('token', token)
                        localStorage.removeItem('token')
                    }

                    this.isAuthenticated = true
                    this.user = sanitizeUser(response.data.user)

                    if (!socketService.isConnected) {
                        socketService.connect(token)
                    }
                    return response.data
                }
            } catch (error) {
                console.error('Code verification failed:', error)
                throw error
            } finally {
                this.isLoading = false
            }
        },
        async loginWithToken(token: string, remember: boolean = true, initialUser?: any) {
            this.isLoading = true
            try {
                if (remember) {
                    localStorage.setItem('token', token)
                    sessionStorage.removeItem('token')
                } else {
                    sessionStorage.setItem('token', token)
                    localStorage.removeItem('token')
                }

                this.isAuthenticated = true
                if (initialUser) {
                    this.user = sanitizeUser({ ...initialUser })
                }

                try {
                    await this.fetchProfile()
                } catch (err) {
                    if (!initialUser) {
                        throw err
                    }
                    this.isAuthenticated = true
                    this.user = sanitizeUser({ ...initialUser })
                }

                if (!socketService.isConnected) {
                    socketService.connect(token)
                }
            } finally {
                this.isLoading = false
            }
        },
        initializeAuth() {
            // Check both storages
            const token = localStorage.getItem('token') || sessionStorage.getItem('token')

            if (token && !socketService.isConnected) {
                console.log('🔌 Connecting to WebSocket (initializeAuth)...')
                socketService.connect(token)
            }
            return !!token
        },
        logout() {
            localStorage.removeItem('token')
            sessionStorage.removeItem('token')
            this.user = null
            this.isAuthenticated = false
            this.friends = []
            this.friendRequests = []

            try {
                useFriendsStore().stopPolling()
                useSteamPurchaseStore().stopPolling()
            } catch {
                // Ignore if stores unavailable during isolated cleanup
            }

            // Disconnect WebSocket
            console.log('🔌 Disconnecting WebSocket...')
            socketService.disconnect()

            if (window.location.hash !== '#/login') {
                window.location.hash = '#/login'
            }
        },
        updateBalance(currency: string, newAmount: number) {
            if (this.user && this.user.balances) {
                const key = currency.toLowerCase();
                if (this.user.balances[key] !== undefined) {
                    this.user.balances[key] = newAmount;
                }
            }
        },
        setTokens(amount: number) {
            if (this.user) {
                this.user.tokens = amount;
            }
        }
    }
})
