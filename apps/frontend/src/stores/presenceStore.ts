import { defineStore } from 'pinia'
import axios from 'axios'

/**
 * Visibility of the user's own presence. When `appearOffline` is true, friends see the user
 * offline on every device, even while connected or in game. The server is the source of truth.
 */
export const usePresenceStore = defineStore('presence', {
    state: () => ({
        appearOffline: false,
        loaded: false,
        saving: false
    }),

    actions: {
        async load() {
            try {
                const response = await axios.get('/presence/visibility')
                this.appearOffline = response.data?.appearOffline === true
                this.loaded = true
            } catch (error) {
                console.error('Failed to load presence visibility:', error)
            }
        },

        /** Applies the choice right away and rolls it back if the server refuses it. */
        async setAppearOffline(appearOffline: boolean) {
            if (this.saving || appearOffline === this.appearOffline) return
            const previous = this.appearOffline
            this.appearOffline = appearOffline
            this.saving = true
            try {
                const response = await axios.put('/presence/visibility', { appearOffline })
                this.appearOffline = response.data?.appearOffline === true
            } catch (error) {
                this.appearOffline = previous
                throw error
            } finally {
                this.saving = false
            }
        },

        reset() {
            this.appearOffline = false
            this.loaded = false
            this.saving = false
        }
    }
})
