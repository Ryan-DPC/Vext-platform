import { defineStore } from 'pinia'
import axios from 'axios'

export const useCategoryStore = defineStore('category', {
    state: () => ({
        categories: [] as any[],
        isLoading: false
    }),
    actions: {
        async fetchCategories() {
            this.isLoading = true
            try {
                const response = await axios.get('/game-categories')
                this.categories = response.data || []
            } catch (error) {
                console.error('Failed to fetch categories:', error)
                this.categories = []
            } finally {
                this.isLoading = false
            }
        },
        async createCategory(name: string, icon: string = '') {
            const response = await axios.post('/game-categories', { name, icon })
            await this.fetchCategories()
            return response.data
        },
        async deleteCategory(categoryId: string) {
            await axios.delete(`/game-categories/${categoryId}`)
            await this.fetchCategories()
        },
        async assignGameToCategory(categoryId: string, gameKey: string) {
            await axios.post(`/game-categories/${categoryId}/assign`, { gameKey })
            await this.fetchCategories()
        }
    }
})
