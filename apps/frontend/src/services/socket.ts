
import { NativeSocketService } from './native-socket';
import { useFriendsStore } from '../stores/friendsStore';
import { useLobbyStore } from '../stores/lobbyStore';
import { useToastStore } from '../stores/toastStore';
import { useUserStore } from '../stores/userStore';
import { useNotificationStore } from '../stores/notificationStore';
import { OneSignalService } from './OneSignal';
import router from '../router';

/** Label for a chat message that has no text (image, voice note or sticker). */
function mediaPreview(data: any): string {
    if (data?.image_url) return '📷 Photo';
    if (data?.audio_url) return '🎤 Message vocal';
    if (data?.sticker_id) return '✨ Sticker';
    return '';
}

// Get WebSocket URL based on environment
const getSocketUrl = () => {
    // Check environment variable first
    if (import.meta.env.VITE_WEBSOCKET_URL) {
        return import.meta.env.VITE_WEBSOCKET_URL;
    }

    let baseUrl = import.meta.env.VITE_WEBSOCKET_URL || import.meta.env.VITE_API_URL || 'https://hoopslive.ch/vext';
    if (baseUrl.includes('onrender.com')) {
        baseUrl = 'https://hoopslive.ch/vext';
    }

    // Convert http/https to ws/wss
    const wsUrl = baseUrl.replace('http', 'ws');
    return `${wsUrl}/ws`; // Append /ws path defined in backend
}

class SocketService {
    private socket: NativeSocketService | null = null;
    private listenersRegistered = false;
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

        // Friend status updates
        this.socket.on('friend:status-changed', (data: any) => {
            console.log('📡 Friend status changed:', data);
            const friendsStore = useFriendsStore();
            friendsStore.updateFriendStatus(data.userId, data.status, data.lobbyId, data.gameName, { platform: data.platform, details: data.details });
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
            // data structure: { lobbyId, fromUserId, fromUsername }
            lobbyStore.addInvite(data.lobbyId, data.fromUserId, data.fromUsername);

            // Show toast
            const toastStore = useToastStore();
            toastStore.addToast({
                message: `${data.fromUsername} invited you to a lobby`,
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
                `${data.fromUsername || 'Un ami'} vous a invité à rejoindre un lobby`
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
            const notificationStore = useNotificationStore();
            const toastStore = useToastStore();

            // Update balance
            if (data?.newBalance !== undefined) {
                userStore.updateBalance('CHF', data.newBalance);
            }

            const gameName = data?.game?.game_name || data?.gameName || 'votre jeu';
            const pricePart = data?.game?.purchase_price != null ? ` pour ${data.game.purchase_price} CHF` : '';

            // Add notification
            notificationStore.addNotification({
                title: 'Achat confirmé',
                message: `Vous avez acheté ${gameName}${pricePart}.`,
                type: 'success',
                actionUrl: '/library'
            });

            // Show toast
            toastStore.success(`Achat réussi : ${gameName}`);
        });

        this.socket.on('transaction:seller_notification', (data: any) => {
            console.log('📡 Seller notification:', data);
            const userStore = useUserStore();
            const notificationStore = useNotificationStore();
            const toastStore = useToastStore();

            // Fetch profile to get updated balance
            userStore.fetchProfile();

            // Add notification
            notificationStore.addNotification({
                title: 'Vente réalisée !',
                message: data.message,
                type: 'success',
                actionUrl: '/profile'
            });

            // Show toast
            toastStore.success(data.message);
        });

        // Wallet / Stripe real-time events
        this.socket.on('wallet:updated', (data: any) => {
            console.log('📡 Wallet updated:', data);
            const userStore = useUserStore();
            const notificationStore = useNotificationStore();
            const toastStore = useToastStore();

            void userStore.fetchProfile();
            window.dispatchEvent(new CustomEvent('wallet:updated', { detail: data }));

            const amt = data?.amount != null ? `${Number(data.amount).toFixed(2)} ${data?.currency || 'CHF'}` : '';
            if (data?.type === 'deposit') {
                toastStore.success(`Dépôt confirmé : +${amt}`);
                notificationStore.addNotification({
                    title: 'Portefeuille crédité',
                    message: `Votre dépôt de ${amt} a été confirmé par Stripe.`,
                    type: 'success',
                    actionUrl: '/wallet'
                });
            } else if (data?.type === 'withdrawal') {
                toastStore.success(`Retrait envoyé : ${amt}`);
                notificationStore.addNotification({
                    title: 'Retrait Stripe Connect',
                    message: `Un transfert de ${amt} a été envoyé vers votre compte Stripe.`,
                    type: 'success',
                    actionUrl: '/wallet'
                });
            } else if (data?.type === 'refund') {
                toastStore.info(`Remboursement traité : -${amt}`);
            } else if (data?.type === 'dispute') {
                toastStore.addToast({ message: 'Portefeuille gelé suite à un litige Stripe.', type: 'warning' });
                notificationStore.addNotification({
                    title: 'Litige Stripe ouvert',
                    message: 'Votre portefeuille est temporairement gelé pendant la vérification du litige.',
                    type: 'warning',
                    actionUrl: '/wallet'
                });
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

        console.log('📡 WebSocket event listeners registered');
    }

    disconnect() {
        this.isConnected = false;
        if (this.socket) {
            this.socket.disconnect();
            // Keep the instance but mark as disconnected/cleanup if needed
            // NativeSocketService handles cleanup in disconnect()
        }
    }

    emit(event: string, data: any) {
        if (this.socket && this.isConnected) {
            console.log(`📤 Emitting: ${event}`, data);
            this.socket.emit(event, data);
        } else {
            console.warn('[Socket] Cannot emit, not connected');
        }
    }

    on(event: string, callback: (data: any) => void) {
        if (this.socket) {
            this.socket.on(event, callback);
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
}

// Singleton instance
export const socketService = new SocketService();
