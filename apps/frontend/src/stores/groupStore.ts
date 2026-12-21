import { defineStore } from 'pinia';
import axios from 'axios';
import { socketService } from '../services/socket';
import { useUserStore } from './userStore';
import { mergePendingMessages } from '../utils/pendingMessages';

const TYPING_TTL_MS = 3500;
const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();

function typingTimerKey(groupId: string, userId: string): string {
    return `${groupId}:${userId}`;
}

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

export interface GroupTypingUser {
    userId: string;
    username: string;
}

export const useGroupStore = defineStore('groups', {
    state: () => ({
        myGroups: [] as Group[],
        activeGroupId: null as string | null,
        messages: {} as Record<string, GroupMessage[]>,
        typingByGroup: {} as Record<string, GroupTypingUser[]>,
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
        },
        activeTypingUsers: (state) => {
            if (!state.activeGroupId) return [];
            return state.typingByGroup[state.activeGroupId] || [];
        }
    },

    actions: {
        /**
         * Loads the user's groups. A silent refresh (e.g. after a reconnection) keeps the current
         * list on screen, without loading state, and keeps it as is if the request fails.
         */
        async fetchMyGroups(silent = false) {
            if (!silent) this.isLoading = true;
            try {
                const response = await axios.get('/groups/my-groups');
                this.myGroups = response.data;
            } catch (error) {
                console.error('Failed to fetch groups:', error);
                if (!silent) this.myGroups = [];
            } finally {
                if (!silent) this.isLoading = false;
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

        /** Reloads the open conversation after a reconnection, keeping the messages still being sent. */
        async resyncActiveGroupMessages() {
            const groupId = this.activeGroupId;
            if (!groupId || !this.messages[groupId]) return;
            try {
                const response = await axios.get(`/groups/${groupId}/messages`);
                const userStore = useUserStore();
                const currentUserId = String(userStore.user?.id || userStore.user?._id || '');
                this.messages[groupId] = mergePendingMessages(
                    Array.isArray(response.data) ? response.data : [],
                    this.messages[groupId] || [],
                    (m: GroupMessage) => String(m.user?.id || '') === currentUserId
                );
            } catch (error) {
                console.error('Failed to resync group messages:', error);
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
                return response.data;
            } catch (error: any) {
                throw new Error(error.response?.data?.message || 'Failed to invite member');
            }
        },

        upsertGroup(group: Group) {
            const idx = this.myGroups.findIndex(g => g.id === group.id);
            if (idx !== -1) {
                this.myGroups[idx] = group;
            } else {
                this.myGroups = [group, ...this.myGroups];
            }
        },

        removeGroupLocal(groupId: string) {
            this.myGroups = this.myGroups.filter(g => g.id !== groupId);
            delete this.messages[groupId];
            this.clearGroupTyping(groupId);
            if (this.activeGroupId === groupId) {
                this.activeGroupId = null;
            }
        },

        updateMemberStatus(userId: string, status: 'online' | 'offline' | 'in-game', gameName?: string | null) {
            if (!userId) return;
            const targetId = String(userId);
            this.myGroups = this.myGroups.map(group => {
                if (!group.members.some(m => String(m.id) === targetId)) {
                    return group;
                }
                return {
                    ...group,
                    members: group.members.map(m =>
                        String(m.id) !== targetId
                            ? m
                            : {
                                  ...m,
                                  status,
                                  is_online: status !== 'offline',
                                  current_game: status === 'in-game' ? gameName ?? m.current_game ?? null : null
                              }
                    )
                };
            });
        },

        async leaveGroup(groupId: string) {
            try {
                await axios.post(`/groups/${groupId}/leave`);

                // Leave WebSocket room
                socketService.emit('group:leave', { groupId });

                this.removeGroupLocal(groupId);
            } catch (error: any) {
                throw new Error(error.response?.data?.message || 'Failed to leave group');
            }
        },

        async deleteGroup(groupId: string) {
            try {
                await axios.delete(`/groups/${groupId}`);
                socketService.emit('group:leave', { groupId });
                this.removeGroupLocal(groupId);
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
            const incomingAuthor = String(message.user?.id || '');
            if (incomingAuthor) {
                this.handleUserStopTyping({ groupId, userId: incomingAuthor });
            }

            if (!this.messages[groupId]) {
                this.messages[groupId] = [];
            }
            const list = this.messages[groupId];
            if (list.some(m => m.id === message.id)) return;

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

        handleMemberJoined(data: { groupId?: string; memberId?: string; group?: Group }) {
            if (data?.group?.id) {
                this.upsertGroup(data.group);
                return;
            }
            if (data?.groupId) {
                void this.fetchMyGroups();
            }
        },

        handleMemberLeft(data: { groupId?: string; userId?: string; group?: Group }) {
            const groupId = data?.groupId ? String(data.groupId) : data?.group?.id ? String(data.group.id) : '';
            if (!groupId) return;

            const userStore = useUserStore();
            const currentUserId = String(userStore.user?.id || userStore.user?._id || '');
            const leftUserId = data?.userId ? String(data.userId) : '';

            if (leftUserId && currentUserId && leftUserId === currentUserId) {
                socketService.emit('group:leave', { groupId });
                this.removeGroupLocal(groupId);
                return;
            }

            if (leftUserId) {
                this.handleUserStopTyping({ groupId, userId: leftUserId });
            }

            if (data?.group?.id) {
                this.upsertGroup(data.group);
                return;
            }

            void this.fetchMyGroups();
        },

        handleGroupDeleted(data: { groupId?: string }) {
            const groupId = data?.groupId ? String(data.groupId) : '';
            if (!groupId) return;
            socketService.emit('group:leave', { groupId });
            this.removeGroupLocal(groupId);
        },

        handleUserTyping(data: { groupId?: string; userId?: string; username?: string }) {
            const groupId = data?.groupId ? String(data.groupId) : '';
            const userId = data?.userId ? String(data.userId) : '';
            if (!groupId || !userId) return;

            const userStore = useUserStore();
            const currentUserId = String(userStore.user?.id || userStore.user?._id || '');
            if (currentUserId && userId === currentUserId) return;

            const username = String(data?.username || '');
            const current = this.typingByGroup[groupId] || [];
            const existingIdx = current.findIndex(u => u.userId === userId);
            const existing = existingIdx >= 0 ? current[existingIdx] : undefined;
            if (existingIdx === -1) {
                this.typingByGroup[groupId] = [...current, { userId, username }];
            } else if (existing && username && existing.username !== username) {
                const copy = [...current];
                copy[existingIdx] = { userId, username };
                this.typingByGroup[groupId] = copy;
            }

            const key = typingTimerKey(groupId, userId);
            const existingTimer = typingTimers.get(key);
            if (existingTimer) {
                clearTimeout(existingTimer);
            }
            typingTimers.set(
                key,
                setTimeout(() => {
                    this.handleUserStopTyping({ groupId, userId });
                }, TYPING_TTL_MS)
            );
        },

        handleUserStopTyping(data: { groupId?: string; userId?: string }) {
            const groupId = data?.groupId ? String(data.groupId) : '';
            const userId = data?.userId ? String(data.userId) : '';
            if (!groupId || !userId) return;

            const key = typingTimerKey(groupId, userId);
            const timer = typingTimers.get(key);
            if (timer) {
                clearTimeout(timer);
                typingTimers.delete(key);
            }

            const current = this.typingByGroup[groupId];
            if (!current) return;
            const next = current.filter(u => u.userId !== userId);
            if (next.length === 0) {
                delete this.typingByGroup[groupId];
            } else {
                this.typingByGroup[groupId] = next;
            }
        },

        clearGroupTyping(groupId: string) {
            const prefix = `${groupId}:`;
            for (const [key, timer] of typingTimers.entries()) {
                if (key.startsWith(prefix)) {
                    clearTimeout(timer);
                    typingTimers.delete(key);
                }
            }
            delete this.typingByGroup[groupId];
        },

        sendTyping(groupId: string) {
            if (!groupId) return;
            socketService.sendGroupTyping(groupId);
        },

        sendStopTyping(groupId: string) {
            if (!groupId) return;
            socketService.sendGroupStopTyping(groupId);
        },

        setupWebSocketListeners() {
            if (this.listenersRegistered) return;
            this.listenersRegistered = true;

            socketService.on('connect', () => {
                if (this.activeGroupId) {
                    socketService.emit('group:join', { groupId: this.activeGroupId });
                }
            });

            socketService.on('group:message-received', (data: GroupMessage) => {
                this.handleMessageReceived(data);
            });

            socketService.on('group:member-joined', (data: any) => {
                this.handleMemberJoined(data);
            });

            socketService.on('group:member-left', (data: any) => {
                this.handleMemberLeft(data);
            });

            socketService.on('group:deleted', (data: any) => {
                this.handleGroupDeleted(data);
            });

            socketService.on('group:typing', (data: any) => {
                this.handleUserTyping(data);
            });

            socketService.on('group:stop-typing', (data: any) => {
                this.handleUserStopTyping(data);
            });
        }
    }
});
