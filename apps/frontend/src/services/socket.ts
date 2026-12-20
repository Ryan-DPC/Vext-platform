
import { NativeSocketService } from './native-socket';
import { useFriendsStore } from '../stores/friendsStore';
import { useLobbyStore } from '../stores/lobbyStore';
import { useToastStore } from '../stores/toastStore';
import { useUserStore } from '../stores/userStore';
import { useNotificationStore } from '../stores/notificationStore';
import { useGroupStore } from '../stores/groupStore';
import { OneSignalService } from './OneSignal';
import router from '../router';
import { resolveSocketUrl } from '../utils/socketUrl';

/** Label for a chat message that has no text (image, voice note or sticker). */
function mediaPreview(data: any): string {
    if (data?.image_url) return '📷 Photo';
    if (data?.audio_url) return '🎤 Message vocal';
    if (data?.sticker_id) return '✨ Sticker';
    return '';
}

/** Events whose loss the user would notice: they wait for the connection instead of being dropped. */
const QUEUED_EVENTS = new Set(['chat:send-message', 'group:send-message', 'group:join']);
/** Queued events older than this are discarded: sending them late would be more confusing than useful. */
const QUEUED_EVENT_TTL_MS = 5 * 60_000;
const MAX_QUEUED_EVENTS = 50;

/** Window event telling open views to reload what they display after a reconnection. */
export const SOCKET_RESYNC_EVENT = 'socket:resync';

interface QueuedEvent {
    event: string;
    data: any;
    queuedAt: number;
}

const getSocketUrl = () =>
    resolveSocketUrl({
        VITE_WEBSOCKET_URL: import.meta.env.VITE_WEBSOCKET_URL,
        VITE_API_URL: import.meta.env.VITE_API_URL
    });

class SocketService {
    private socket: NativeSocketService | null = null;
    private listenersRegistered = false;
    private pendingListeners: Array<{ event: string; callback: (data: any) => void }> = [];
    private outgoingQueue: QueuedEvent[] = [];
    private hasConnectedOnce = false;
    public isConnected = false;

    connect(token: string) {
        // If already connected, just mark as connected
        if (this.socket && this.isConnected) {
            console.log('✅ Already connected to WebSocket');
            return;
        }

        // Initialize socket connection to central WebSocket server
        const socketUrl = getSocketUrl();
        console.log('🔌 Connecting to socket:', socketUrl);

        // Re-use instance if exists but disconnnected, or create new
        if (!this.socket) {
            this.socket = new NativeSocketService(socketUrl);
            for (const entry of this.pendingListeners) {
                this.socket.on(entry.event, entry.callback);
            }
            this.pendingListeners = [];
        }

        // NativeSocketService handles auth via connect(token) which appends query param
        this.socket.connect(token);

        if (this.listenersRegistered) {
            return;
        }
        this.listenersRegistered = true;

        // Connection established
        this.socket.on('connect', () => {
            console.log('✅ Connected to WebSocket server');
            this.isConnected = true;
            this.flushOutgoingQueue();
            const isReconnection = this.hasConnectedOnce;
            this.hasConnectedOnce = true;
            // Events published while the socket was down are lost: resync everything that is shown live.
            void useNotificationStore().refresh(true);
            if (isReconnection) this.resyncAfterReconnect();
        });

        // Disconnection handling
        this.socket.on('disconnect', () => {
            console.log('❌ Disconnected from WebSocket server');
            this.isConnected = false;
        });

        // Connection errors
        this.socket.on('connect_error', (error: any) => {
            console.error('❌ Connection error:', error);
        });

        // Group events are handled on every page, not only once the Social or Library view was opened.
        useGroupStore().setupWebSocketListeners();

        // Friend status updates
        this.socket.on('friend:status-changed', (data: any) => {
            console.log('📡 Friend status changed:', data);
            const friendsStore = useFriendsStore();
            friendsStore.updateFriendStatus(data.userId, data.status, data.lobbyId, data.gameName, { platform: data.platform, details: data.details });
            useGroupStore().updateMemberStatus(data.userId, data.status, data.gameName);
        });

        // Friend request notifications
        this.socket.on('friend:request-sent', (data: any) => {
            console.log('📡 Friend request received:', data);
            const friendsStore = useFriendsStore();
            friendsStore.fetchFriendRequests();

            const toastStore = useToastStore();
            toastStore.info('New friend request received');
            void OneSignalService.sendDesktopNotification(
                'Demande d\'ami',
                `${data?.fromUsername || 'Un joueur'} vous a envoyé une demande d'ami`
            );
        });

        this.socket.on('friend:request-accepted-notification', (data: any) => {
            console.log('📡 Friend request accepted:', data);
            const friendsStore = useFriendsStore();
            void friendsStore.fetchFriends(true);

            const toastStore = useToastStore();
            toastStore.success('Friend request accepted');
        });

        this.socket.on('friend:request-rejected', (data: any) => {
            console.log('📡 Friend request rejected:', data);
            useFriendsStore().handleFriendRequestRejected(data?.requestId);
        });

        this.socket.on('friend:removed', (data: any) => {
            console.log('📡 Friend removed:', data);
            useFriendsStore().handleFriendRemoved([data?.fromUserId, data?.friendId]);
        });

        // Lobby events
        this.socket.on('lobby:invite-received', (data: any) => {
            console.log('📡 Lobby invite received:', data);
            const lobbyStore = useLobbyStore();
            const fromUserId = data?.fromUserId ?? data?.fromUser?.id;
            const fromUsername = data?.fromUsername ?? data?.fromUser?.username ?? 'Un ami';
            lobbyStore.addInvite(data.lobbyId, fromUserId, fromUsername);

            // Show toast
            const toastStore = useToastStore();
            toastStore.addToast({
                message: `${fromUsername} invited you to a lobby`,
                type: 'info',
                duration: 10000,
                action: {
                    label: 'Join',
                    callback: () => {
                        lobbyStore.joinLobby(data.lobbyId);
                        router.push('/lobby');
                    }
                }
            });
            void OneSignalService.sendDesktopNotification(
                'Invitation au lobby',
                `${fromUsername} vous a invité à rejoindre un lobby`
            );
        });

        this.socket.on('lobby:player-joined', (data: any) => {
            console.log('📡 Player joined lobby:', data);
            const lobbyStore = useLobbyStore();
            lobbyStore.updateLobbyPlayers(data.players);
        });

        this.socket.on('lobby:player-left', (data: any) => {
            console.log('📡 Player left lobby:', data);
            const lobbyStore = useLobbyStore();
            lobbyStore.updateLobbyPlayers(data.players);
        });

        // Chat events
        this.socket.on('chat:message-received', (data: any) => {
            console.log('📡 Chat message received:', data);
            // Will be handled by Chat.vue component
            window.dispatchEvent(new CustomEvent('chat:new-message', { detail: data }));

            // Show toast if not on chat page with this user
            const currentRoute = router.currentRoute.value;
            const isChattingWithUser = currentRoute.name === 'chat' && currentRoute.params.friendId === data.from_user_id;

            if (!isChattingWithUser) {
                const toastStore = useToastStore();
                toastStore.info(`New message from ${data.from_username || 'Friend'}`);
            }
            void OneSignalService.sendDesktopNotification(
                `Message de ${data.from_username || 'Ami'}`,
                data.content || data.message || mediaPreview(data) || 'Vous avez reçu un nouveau message'
            );
        });

        this.socket.on('chat:typing', (data: any) => {
            window.dispatchEvent(new CustomEvent('chat:typing', { detail: data }));
        });

        this.socket.on('chat:stop-typing', (data: any) => {
            window.dispatchEvent(new CustomEvent('chat:stop-typing', { detail: data }));
        });

        // Transaction events
        this.socket.on('transaction:success', (data: any) => {
            console.log('📡 Transaction success:', data);
            const userStore = useUserStore();
            const toastStore = useToastStore();

            // Update balance
            if (data?.newBalance !== undefined) {
                userStore.updateBalance('CHF', data.newBalance);
            }

            const gameName = data?.game?.game_name || data?.gameName || 'votre jeu';
            // Show toast
            toastStore.success(`Achat réussi : ${gameName}`);
        });

        this.socket.on('transaction:seller_notification', (data: any) => {
            console.log('📡 Seller notification:', data);
            const userStore = useUserStore();
            const toastStore = useToastStore();

            // Fetch profile to get updated balance
            userStore.fetchProfile();

            // Show toast
            toastStore.success(data.message);
        });

        // Wallet / Stripe real-time events
        this.socket.on('wallet:updated', (data: any) => {
            console.log('📡 Wallet updated:', data);
            const userStore = useUserStore();
            const toastStore = useToastStore();

            void userStore.fetchProfile();
            window.dispatchEvent(new CustomEvent('wallet:updated', { detail: data }));

            const amt = data?.amount != null ? `${Number(data.amount).toFixed(2)} ${data?.currency || 'CHF'}` : '';
            if (data?.type === 'deposit') {
                toastStore.success(`Dépôt confirmé : +${amt}`);
            } else if (data?.type === 'withdrawal') {
                toastStore.success(`Retrait envoyé : ${amt}`);
            } else if (data?.type === 'refund') {
                toastStore.info(`Remboursement traité : -${amt}`);
            } else if (data?.type === 'dispute') {
                toastStore.addToast({ message: 'Portefeuille gelé suite à un litige Stripe.', type: 'warning' });
            } else if (data?.type === 'dispute_closed') {
                if (data?.disputeStatus === 'won' && !data?.walletFrozen) {
                    toastStore.success('Litige clos en votre faveur : portefeuille débloqué.');
                } else {
                    toastStore.info(`Litige Stripe clôturé (${data?.disputeStatus || 'terminé'}).`);
                }
            } else if (data?.type === 'connect_updated' && data?.payoutsEnabled) {
                toastStore.success('Compte Stripe Connect activé pour les retraits.');
            }
        });

        // Persistent notifications, created and stored by the server.
        this.socket.on('notification:new', (data: any) => {
            useNotificationStore().receive(data);
        });

        console.log('📡 WebSocket event listeners registered');
    }

    disconnect() {
        this.isConnected = false;
        this.hasConnectedOnce = false;
        this.outgoingQueue = [];
        if (this.socket) {
            this.socket.disconnect();
        }
    }

    /**
     * Sends an event. Messages and room joins emitted while the connection is down
     * are kept and sent as soon as it is back, so nothing typed by the user is lost.
     */
    emit(event: string, data: any) {
        if (this.socket && this.isConnected && this.socket.emit(event, data)) {
            return;
        }
        if (!QUEUED_EVENTS.has(event)) {
            console.warn(`[Socket] Cannot emit ${event}, not connected`);
            return;
        }
        this.outgoingQueue.push({ event, data, queuedAt: Date.now() });
        if (this.outgoingQueue.length > MAX_QUEUED_EVENTS) {
            this.outgoingQueue.splice(0, this.outgoingQueue.length - MAX_QUEUED_EVENTS);
        }
        this.socket?.ensureConnected();
    }

    /** Sends the events queued while disconnected, in their original order. */
    private flushOutgoingQueue() {
        if (!this.socket || this.outgoingQueue.length === 0) return;
        const now = Date.now();
        const pending = this.outgoingQueue.filter((entry) => now - entry.queuedAt <= QUEUED_EVENT_TTL_MS);
        this.outgoingQueue = [];
        for (let i = 0; i < pending.length; i++) {
            if (!this.socket.emit(pending[i].event, pending[i].data)) {
                this.outgoingQueue = pending.slice(i);
                return;
            }
        }
    }

    /** Reloads the live data whose updates may have been missed while the socket was down. */
    private resyncAfterReconnect() {
        if (!useUserStore().isAuthenticated) return;
        const friendsStore = useFriendsStore();
        void friendsStore.fetchFriends(true);
        void friendsStore.fetchFriendRequests();
        const groupStore = useGroupStore();
        void groupStore.fetchMyGroups(true);
        void groupStore.resyncActiveGroupMessages();
        window.dispatchEvent(new CustomEvent(SOCKET_RESYNC_EVENT));
    }

    on(event: string, callback: (data: any) => void) {
        if (this.socket) {
            this.socket.on(event, callback);
        } else {
            this.pendingListeners.push({ event, callback });
        }
    }

    off(event: string, callback?: (data: any) => void) {
        if (this.socket) {
            if (callback) {
                this.socket.off(event, callback);
            } else {
                this.socket.removeAllListeners(event);
            }
        }
        this.pendingListeners = this.pendingListeners.filter((entry) =>
            entry.event !== event ? true : callback ? entry.callback !== callback : false
        );
    }

    // Specific methods for common actions
    sendLobbyInvite(friendId: string, lobbyId: string) {
        this.emit('lobby:invite', { friendId, lobbyId });
    }

    updateStatus(status: 'online' | 'offline' | 'in-game', lobbyId?: string, gameName?: string) {
        this.emit('user:status-update', { status, lobbyId, gameName });
    }

    sendChatMessage(toUserId: string, content: string) {
        this.emit('chat:send-message', { toUserId, content });
    }

    sendTyping(toUserId: string) {
        this.emit('chat:typing', { toUserId });
    }

    sendStopTyping(toUserId: string) {
        this.emit('chat:stop-typing', { toUserId });
    }

    sendGroupTyping(groupId: string) {
        this.emit('group:typing', { groupId });
    }

    sendGroupStopTyping(groupId: string) {
        this.emit('group:stop-typing', { groupId });
    }
}

// Singleton instance
export const socketService = new SocketService();
