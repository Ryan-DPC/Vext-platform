import { defineStore } from 'pinia';
import axios from 'axios';
import { socketService } from '../services/socket';

export interface GroupMember {
    id: string;
    username: string;
    profile_pic?: string;
    status?: 'online' | 'in-game' | 'offline';
    current_game?: string | null;
    is_online?: boolean;
}

export interface Group {
    id: string;
    name: string;
    description?: string;
    owner_id: string;
    members: GroupMember[];
    icon_url?: string;
    created_at: string;
    updated_at: string;
}

export interface GroupMessage {
    id: string;
    group_id: string;
    user: {
        id: string;
        username: string;
        profile_pic?: string;
    };
    content: string;
    image_url?: string | null;
    audio_url?: string | null;
    audio_duration_ms?: number | null;
    sticker_id?: string | null;
    created_at: string;
    pending?: boolean;
}

export const useGroupStore = defineStore('groups', {
    state: () => ({
        myGroups: [] as Group[],
        activeGroupId: null as string | null,
        messages: {} as Record<string, GroupMessage[]>,
        isLoading: false,
        listenersRegistered: false
    }),

    getters: {
        activeGroup: (state) => {
            if (!state.activeGroupId) return null;
            return state.myGroups.find(g => g.id === state.activeGroupId) || null;
        },
        activeMessages: (state) => {
            if (!state.activeGroupId) return [];
            return state.messages[state.activeGroupId] || [];
        }
    },

    actions: {
        async fetchMyGroups() {
            this.isLoading = true;
            try {
                const response = await axios.get('/groups/my-groups');
                this.myGroups = response.data;
            } catch (error) {
                console.error('Failed to fetch groups:', error);
                this.myGroups = [];
            } finally {
                this.isLoading = false;
            }
        },

        async createGroup(name: string, description?: string, iconUrl?: string) {
            try {
                const response = await axios.post('/groups/create', {
                    name,
                    description,
                    iconUrl
                });

                if (response.data.success) {
                    await this.fetchMyGroups();
                    return response.data.group;
                }
            } catch (error: any) {
                throw new Error(error.response?.data?.message || 'Failed to create group');
            }
        },

        async selectGroup(groupId: string) {
            this.activeGroupId = groupId;

            // Fetch messages if not already loaded
            if (!this.messages[groupId]) {
                await this.fetchMessages(groupId);
            }

            // Join WebSocket room
            socketService.emit('group:join', { groupId });
        },

        async fetchMessages(groupId: string) {
            try {
                const response = await axios.get(`/groups/${groupId}/messages`);
                this.messages[groupId] = response.data;
            } catch (error) {
                console.error('Failed to fetch messages:', error);
                this.messages[groupId] = [];
            }
        },

        sendMessage(content: string) {
            if (!this.activeGroupId) return;

            socketService.emit('group:send-message', {
                groupId: this.activeGroupId,
                content
            });
        },

        async inviteMember(groupId: string, friendId: string) {
            try {
                const response = await axios.post(`/groups/${groupId}/invite`, { friendId });
                const updated: Group | undefined = response.data?.group;
                if (updated) {
                    this.myGroups = this.myGroups.map(g => (g.id === groupId ? updated : g));
                } else {
                    await this.fetchMyGroups();
                }
                return true;
            } catch (error: any) {
                throw new Error(error.response?.data?.message || 'Failed to invite member');
            }
        },

        async leaveGroup(groupId: string) {
            try {
                await axios.post(`/groups/${groupId}/leave`);

                // Leave WebSocket room
                socketService.emit('group:leave', { groupId });

                // Remove group from list
                this.myGroups = this.myGroups.filter(g => g.id !== groupId);

                if (this.activeGroupId === groupId) {
                    this.activeGroupId = null;
                }
            } catch (error: any) {
                throw new Error(error.response?.data?.message || 'Failed to leave group');
            }
        },

        async deleteGroup(groupId: string) {
            try {
                await axios.delete(`/groups/${groupId}`);
                this.myGroups = this.myGroups.filter(g => g.id !== groupId);

                if (this.activeGroupId === groupId) {
                    this.activeGroupId = null;
                }
            } catch (error: any) {
                throw new Error(error.response?.data?.message || 'Failed to delete group');
            }
        },

        addOptimisticMessage(groupId: string, message: GroupMessage) {
            if (!this.messages[groupId]) {
                this.messages[groupId] = [];
            }
            this.messages[groupId].push(message);
        },

        reconcileOptimisticMessage(groupId: string, tempId: string, saved: GroupMessage) {
            const list = this.messages[groupId];
            if (!list) {
                this.messages[groupId] = [saved];
                return;
            }
            if (list.some(m => m.id === saved.id)) {
                this.messages[groupId] = list.filter(m => m.id !== tempId);
                return;
            }
            const idx = list.findIndex(m => m.id === tempId);
            if (idx !== -1) {
                list[idx] = saved;
            } else {
                list.push(saved);
            }
        },

        removeOptimisticMessage(groupId: string, tempId: string) {
            const list = this.messages[groupId];
            if (!list) return;
            this.messages[groupId] = list.filter(m => m.id !== tempId);
        },

        // WebSocket event handlers
        handleMessageReceived(message: GroupMessage) {
            const groupId = message.group_id;
            if (!this.messages[groupId]) {
                this.messages[groupId] = [];
            }
            const list = this.messages[groupId];
            if (list.some(m => m.id === message.id)) return;

            const incomingAuthor = String(message.user?.id || '');
            const tempIdx = list.findIndex(m => {
                if (!String(m.id).startsWith('temp-') || String(m.user?.id || '') !== incomingAuthor) return false;
                if (message.sticker_id && m.sticker_id === message.sticker_id) return true;
                if (m.pending && ((message.image_url && m.image_url) || (message.audio_url && m.audio_url))) return true;
                return !message.image_url && !message.audio_url && !message.sticker_id
                    && !m.image_url && !m.audio_url && !m.sticker_id
                    && m.content.trim() === message.content.trim();
            });

            if (tempIdx !== -1) {
                list[tempIdx] = message;
                return;
            }
            list.push(message);
        },

        setupWebSocketListeners() {
            if (this.listenersRegistered) return;
            this.listenersRegistered = true;
            socketService.on('group:message-received', (data: GroupMessage) => {
                this.handleMessageReceived(data);
            });

            socketService.on('group:member-joined', (data: any) => {
                console.log('Member joined:', data);
                // Optionally refresh group details
            });

            socketService.on('group:member-left', (data: any) => {
                console.log('Member left:', data);
                // Optionally refresh group details
            });
        }
    }
});
