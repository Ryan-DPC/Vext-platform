import { defineStore } from 'pinia'
import axios from 'axios'

export interface Notification {
    id: string
    title: string
    message: string
    type: 'info' | 'success' | 'warning' | 'error' | 'invite'
    read: boolean
    timestamp: string
    actionUrl?: string
}

const MAX_NOTIFICATIONS = 100

/** Keeps the list unique by id and sorted newest first. */
function mergeNotifications(current: Notification[], incoming: Notification[]): Notification[] {
    const byId = new Map<string, Notification>()
    for (const n of [...current, ...incoming]) byId.set(n.id, n)
    return [...byId.values()]
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
        .slice(0, MAX_NOTIFICATIONS)
}

/**
 * Notifications are persisted by the server. The store only mirrors them:
 * it loads them on sign-in, receives new ones over WebSocket (`notification:new`)
 * and writes the read state back so it survives a reload.
 */
export const useNotificationStore = defineStore('notification', {
    state: () => ({
        notifications: [] as Notification[],
        isPopupOpen: false,
        loaded: false
    }),

    getters: {
        unreadCount: (state) => state.notifications.filter(n => !n.read).length
    },

    actions: {
        togglePopup() {
            this.isPopupOpen = !this.isPopupOpen
        },

        async fetchNotifications() {
            try {
                const response = await axios.get<Notification[]>('/notifications')
                this.notifications = mergeNotifications([], Array.isArray(response.data) ? response.data : [])
                this.loaded = true
            } catch (error) {
                console.error('Failed to load notifications:', error)
            }
        },

        /** Adds a notification pushed by the server, ignoring duplicates. */
        receive(notification: Notification) {
            if (!notification?.id) return
            this.notifications = mergeNotifications(this.notifications, [notification])
        },

        async markAsRead(id: string) {
            const notification = this.notifications.find(n => n.id === id)
            if (!notification || notification.read) return
            notification.read = true
            try {
                await axios.post(`/notifications/${id}/read`)
            } catch (error) {
                notification.read = false
                console.error('Failed to mark notification as read:', error)
            }
        },

        async markAllAsRead() {
            const unread = this.notifications.filter(n => !n.read)
            if (unread.length === 0) return
            unread.forEach(n => { n.read = true })
            try {
                await axios.post('/notifications/read-all')
            } catch (error) {
                unread.forEach(n => { n.read = false })
                console.error('Failed to mark notifications as read:', error)
            }
        },

        async removeNotification(id: string) {
            const previous = this.notifications
            this.notifications = this.notifications.filter(n => n.id !== id)
            try {
                await axios.delete(`/notifications/${id}`)
            } catch (error) {
                this.notifications = previous
                console.error('Failed to delete notification:', error)
            }
        },

        async removeAll() {
            const previous = this.notifications
            if (previous.length === 0) return
            this.notifications = []
            try {
                await axios.delete('/notifications')
            } catch (error) {
                this.notifications = previous
                console.error('Failed to delete notifications:', error)
            }
        },

        clear() {
            this.notifications = []
            this.loaded = false
            this.isPopupOpen = false
        }
    }
})
