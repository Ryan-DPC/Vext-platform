import { defineStore } from 'pinia'
import axios from 'axios'
import { useUserStore } from './userStore'
import { createRequestSequence, filterKey, isFresh } from '../utils/requestCache'

/** Store items fetched less than this long ago are shown without refetching. */
export const STORE_ITEMS_TTL_MS = 60_000

const storeItemsSequence = createRequestSequence()

export const useItemStore = defineStore('item', {
    state: () => ({
        storeItems: [] as any[],
        myItems: [] as any[],
        /** True only during the very first load, when there is nothing to show yet. */
        isLoading: false,
        /** True once store items have been fetched at least once (successfully or not). */
        loaded: false,
        loadedFilterKey: '',
        fetchedAt: 0
    }),
    actions: {
        /**
         * Stale-while-revalidate: cached items stay displayed while a refresh runs,
         * and a fresh result for the same filters is reused without any request.
         */
        async fetchStoreItems(filters: any = {}, force = false) {
            const key = filterKey({ type: filters.type, rarity: filters.rarity })
            if (!force && this.loaded && key === this.loadedFilterKey && isFresh(this.fetchedAt, STORE_ITEMS_TTL_MS)) return

            const requestId = storeItemsSequence.next()
            if (!this.loaded) this.isLoading = true
            try {
                const params = new URLSearchParams()
                if (filters.type) params.set('type', filters.type)
                if (filters.rarity) params.set('rarity', filters.rarity)

                const response = await axios.get(`/items/store?${params}`)
                if (!storeItemsSequence.isLatest(requestId)) return
                // Handle both array response and { items: [] } response structure
                this.storeItems = Array.isArray(response.data) ? response.data : (response.data.items || [])
                this.loadedFilterKey = key
                this.fetchedAt = Date.now()
            } catch (error) {
                console.error('Failed to fetch store items:', error)
                // Keep the last known items on screen rather than blanking the page
                if (!this.loaded) this.storeItems = []
            } finally {
                if (storeItemsSequence.isLatest(requestId)) {
                    this.loaded = true
                    this.isLoading = false
                }
            }
        },
        /** Clears every cached item data, e.g. on logout. */
        reset() {
            storeItemsSequence.next()
            this.storeItems = []
            this.myItems = []
            this.isLoading = false
            this.loaded = false
            this.loadedFilterKey = ''
            this.fetchedAt = 0
        },
        async fetchMyItems() {
            try {
                const response = await axios.get('/items/my-items')
                // Backend returns array directly, not wrapped
                this.myItems = Array.isArray(response.data) ? response.data : (response.data.items || [])
            } catch (error) {
                console.error('Failed to fetch my items:', error)
                this.myItems = []
            }
        },
        async purchaseItem(itemId: string) {
            try {
                const response = await axios.post('/items/purchase', { itemId })
                await this.fetchMyItems()
                await this.fetchStoreItems({}, true) // Force refresh to update 'owned' status

                // Update user tokens immediately
                const userStore = useUserStore()
                if (response.data.remainingTokens !== undefined) {
                    userStore.setTokens(response.data.remainingTokens)
                }

                return response.data
            } catch (error) {
                throw error
            }
        },
        async equipItem(itemId: string) {
            try {
                const response = await axios.post('/items/equip', { itemId })
                await this.fetchMyItems()

                // If profile picture was equipped, update user profile to sync avatar
                if (response.data.profile_pic_url) {
                    const userStore = useUserStore()
                    await userStore.fetchProfile()
                }

                return response.data
            } catch (error) {
                throw error
            }
        },
        async unequipItem(itemId: string) {
            try {
                const response = await axios.post('/items/unequip', { itemId })
                await this.fetchMyItems()
                return response.data
            } catch (error) {
                throw error
            }
        }
    }
})
