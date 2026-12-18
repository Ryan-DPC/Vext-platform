import { defineStore } from 'pinia'
import axios from 'axios'
import { useUserStore } from './userStore'
import { createRequestSequence, filterKey, isFresh } from '../utils/requestCache'

/** Listings fetched less than this long ago are shown without refetching. */
export const USED_GAMES_TTL_MS = 30_000

const usedGamesSequence = createRequestSequence()

export const useMarketplaceStore = defineStore('marketplace', {
    state: () => ({
        usedGames: [] as any[],
        ownedGames: [] as any[],
        activeSales: [] as any[],
        transactions: [] as any[],
        /** True only during the very first load, when there is nothing to show yet. */
        isLoading: false,
        /** True once listings have been fetched at least once (successfully or not). */
        loaded: false,
        activeSalesLoaded: false,
        transactionsLoaded: false,
        loadedFilterKey: '',
        fetchedAt: 0
    }),
    actions: {
        /**
         * Stale-while-revalidate: current listings stay displayed while a refresh
         * (or a filter change) runs, and a fresh result is reused without any request.
         */
        async fetchUsedGames(filters: any = {}, force = false) {
            const key = filterKey({ minPrice: filters.minPrice, maxPrice: filters.maxPrice, genre: filters.genre, sort: filters.sort })
            if (!force && this.loaded && key === this.loadedFilterKey && isFresh(this.fetchedAt, USED_GAMES_TTL_MS)) return

            const requestId = usedGamesSequence.next()
            if (!this.loaded) this.isLoading = true
            try {
                const params = new URLSearchParams()
                if (filters.minPrice) params.set('minPrice', filters.minPrice)
                if (filters.maxPrice) params.set('maxPrice', filters.maxPrice)
                if (filters.genre) params.set('genre', filters.genre)
                if (filters.sort) params.set('sort', filters.sort)

                const response = await axios.get(`/game-ownership/marketplace?${params}`)
                if (!usedGamesSequence.isLatest(requestId)) return
                this.usedGames = response.data || []
                this.loadedFilterKey = key
                this.fetchedAt = Date.now()
            } catch (error) {
                console.error('Failed to fetch used games:', error)
                // Keep the last known listings on screen rather than blanking the page
                if (!this.loaded) this.usedGames = []
            } finally {
                if (usedGamesSequence.isLatest(requestId)) {
                    this.loaded = true
                    this.isLoading = false
                }
            }
        },
        /** Clears every cached marketplace data, e.g. on logout. */
        reset() {
            usedGamesSequence.next()
            this.usedGames = []
            this.ownedGames = []
            this.activeSales = []
            this.transactions = []
            this.isLoading = false
            this.loaded = false
            this.activeSalesLoaded = false
            this.transactionsLoaded = false
            this.loadedFilterKey = ''
            this.fetchedAt = 0
        },
        async fetchOwnedGames() {
            try {
                const response = await axios.get('/game-ownership/my-games')
                this.ownedGames = response.data || []
            } catch (error) {
                console.error('Failed to fetch owned games:', error)
                this.ownedGames = []
            }
        },
        async fetchActiveSales() {
            try {
                const response = await axios.get('/game-ownership/my-sales')
                this.activeSales = response.data || []
            } catch (error) {
                console.error('Failed to fetch active sales:', error)
                if (!this.activeSalesLoaded) this.activeSales = []
            } finally {
                this.activeSalesLoaded = true
            }
        },
        async fetchTransactions() {
            try {
                const response = await axios.get('/game-ownership/transactions')
                this.transactions = response.data || []
            } catch (error) {
                console.error('Failed to fetch transactions:', error)
                if (!this.transactionsLoaded) this.transactions = []
            } finally {
                this.transactionsLoaded = true
            }
        },
        async buyUsedGame(ownershipToken: string, sellerId: string) {
            try {
                const response = await axios.post('/library/purchase-used', { ownershipToken, sellerId })
                return response.data
            } catch (error: any) {
                throw new Error(error?.response?.data?.message || 'Transaction failed')
            } finally {
                this.fetchUsedGames({}, true)
                useUserStore().fetchProfile()
            }
        },
        async sellGame(gameKey: string, askingPrice: number) {
            const response = await axios.post('/game-ownership/sell', {
                gameKey,
                askingPrice
            })
            await this.fetchActiveSales()
            return response.data
        },
        async cancelSale(ownershipToken: string) {
            await axios.post('/game-ownership/cancel-sale', { ownershipToken })
            await this.fetchActiveSales()
        },
        async fetchGameStats(gameKey: string) {
            try {
                const response = await axios.get(`/game-ownership/stats/${gameKey}`)
                return response.data
            } catch (error) {
                console.error('Failed to fetch game stats:', error)
                return null
            }
        },
        async deleteListing(ownershipToken: string) {
            await axios.delete(`/game-ownership/marketplace/${ownershipToken}`)
            await this.fetchUsedGames({}, true)
        }
    }
})
