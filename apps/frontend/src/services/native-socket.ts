import { ref } from 'vue';
import { getFreshAccessToken } from '../utils/authSession';

export const wsConnected = ref(false);

type Listener = (data: any) => void;

/** Interval between two application-level pings sent to the server. */
const HEARTBEAT_INTERVAL_MS = 25_000;
/** A connection that received nothing (not even a pong) for this long is considered dead. */
const HEARTBEAT_TIMEOUT_MS = 60_000;

export class NativeSocketService {
    private ws: WebSocket | null = null;
    private url: string;
    private token: string | undefined;
    private baseReconnectInterval: number = 1000;
    private maxReconnectInterval: number = 30000;
    private reconnectAttempts: number = 0;
    private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    private lastMessageAt: number = 0;
    /** Older servers ignore pings: the dead-connection timeout only applies once a pong was seen. */
    private serverAnswersPing: boolean = false;
    private shouldReconnect: boolean = true;
    private wakeListenersAttached: boolean = false;
    public isConnected: boolean = false;
    public id: string = '';
    private listeners: Map<string, Listener[]> = new Map();

    constructor(url: string) {
        this.url = url;
    }

    public connect(token?: string) {
        if (token) this.token = token;

        if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
            console.log('⚠️ WS already connected or connecting, skipping...');
            return;
        }

        this.shouldReconnect = true;
        this.clearReconnectTimer();
        this.attachWakeListeners();

        let wsUrl = this.url;
        if (this.token) {
            const separator = wsUrl.includes('?') ? '&' : '?';
            wsUrl = `${wsUrl}${separator}token=${encodeURIComponent(this.token)}`;
        }

        let socket: WebSocket;
        try {
            socket = new WebSocket(wsUrl);
        } catch {
            console.error('Invalid WebSocket URL:', this.url);
            this.scheduleReconnect();
            return;
        }
        this.ws = socket;

        socket.onopen = () => {
            if (this.ws !== socket) return;
            console.log('✅ WS Connected');
            this.isConnected = true;
            wsConnected.value = true;
            this.reconnectAttempts = 0;
            this.lastMessageAt = Date.now();
            this.startHeartbeat();
            this.emitLocal('connect', null);
        };

        socket.onmessage = (event) => {
            if (this.ws !== socket) return;
            this.lastMessageAt = Date.now();
            try {
                const message = JSON.parse(event.data);
                if (message.type === 'pong') {
                    this.serverAnswersPing = true;
                } else if (message.type) {
                    this.emitLocal(message.type, message.data);
                }
            } catch (e) {
                console.error('WS Parse Error:', e);
            }
        };

        socket.onclose = () => {
            // A socket replaced by a newer one must not touch the current state.
            if (this.ws !== socket) return;
            this.handleClosed();
        };

        socket.onerror = (error) => {
            if (this.ws !== socket) return;
            console.error('WS Error:', error);
            this.emitLocal('connect_error', error);
        };
    }

    public disconnect() {
        this.shouldReconnect = false;
        this.clearReconnectTimer();
        this.stopHeartbeat();
        this.detachWakeListeners();
        this.reconnectAttempts = 0;
        this.isConnected = false;
        wsConnected.value = false;
        if (this.ws) {
            const socket = this.ws;
            this.ws = null;
            socket.close();
        }
    }

    /**
     * Reconnects right away when the connection is down or silently dead,
     * e.g. after the computer wakes up or the network comes back.
     */
    public ensureConnected() {
        if (!this.shouldReconnect) return;

        const socket = this.ws;
        const isStale = socket?.readyState === WebSocket.OPEN && this.isHeartbeatLost();

        if (isStale) {
            this.dropConnection();
            return;
        }

        if (!socket || socket.readyState === WebSocket.CLOSED || socket.readyState === WebSocket.CLOSING) {
            this.reconnectAttempts = 0;
            void this.reconnectNow();
        }
    }

    public emit(event: string, data?: any): boolean {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({ type: event, data }));
            return true;
        }
        console.warn('WS not connected, cannot emit:', event);
        return false;
    }

    public on(event: string, callback: Listener) {
        if (!this.listeners.has(event)) {
            this.listeners.set(event, []);
        }
        this.listeners.get(event)?.push(callback);
    }

    public off(event: string, callback?: Listener) {
        if (!this.listeners.has(event)) return;

        if (callback) {
            const list = this.listeners.get(event)!;
            this.listeners.set(event, list.filter(cb => cb !== callback));
        } else {
            this.listeners.delete(event);
        }
    }

    public removeAllListeners(event?: string) {
        if (event) {
            this.listeners.delete(event);
        } else {
            this.listeners.clear();
        }
    }

    public close() {
        this.disconnect();
    }

    private handleClosed() {
        console.log('❌ WS Disconnected');
        this.ws = null;
        this.stopHeartbeat();
        const wasConnected = this.isConnected;
        this.isConnected = false;
        wsConnected.value = false;
        if (wasConnected) this.emitLocal('disconnect', null);
        this.scheduleReconnect();
    }

    /** Abandons a connection that stopped answering and starts a new one immediately. */
    private dropConnection() {
        const socket = this.ws;
        if (!socket) return;
        console.warn('⚠️ WS heartbeat lost, reconnecting');
        socket.onopen = null;
        socket.onmessage = null;
        socket.onclose = null;
        socket.onerror = null;
        try {
            socket.close();
        } catch {
            // The socket is already unusable.
        }
        this.reconnectAttempts = 0;
        this.handleClosed();
    }

    private scheduleReconnect() {
        if (!this.shouldReconnect || this.reconnectTimer) return;
        const delay = Math.min(
            this.baseReconnectInterval * Math.pow(2, this.reconnectAttempts),
            this.maxReconnectInterval
        );
        this.reconnectAttempts += 1;
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            void this.reconnectNow();
        }, delay);
    }

    private async reconnectNow() {
        this.clearReconnectTimer();
        // The first token may have expired meanwhile: reconnect with a fresh one.
        if (this.token) {
            this.token = (await getFreshAccessToken()) ?? this.token;
        }
        if (this.shouldReconnect) this.connect();
    }

    private clearReconnectTimer() {
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
    }

    private startHeartbeat() {
        this.stopHeartbeat();
        this.heartbeatTimer = setInterval(() => {
            if (this.isHeartbeatLost()) {
                this.dropConnection();
                return;
            }
            this.emit('ping');
        }, HEARTBEAT_INTERVAL_MS);
    }

    private isHeartbeatLost(): boolean {
        return this.serverAnswersPing && Date.now() - this.lastMessageAt > HEARTBEAT_TIMEOUT_MS;
    }

    private stopHeartbeat() {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
    }

    private readonly onWake = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        this.ensureConnected();
    };

    private attachWakeListeners() {
        if (this.wakeListenersAttached || typeof window === 'undefined') return;
        this.wakeListenersAttached = true;
        window.addEventListener('online', this.onWake);
        window.addEventListener('focus', this.onWake);
        document.addEventListener('visibilitychange', this.onWake);
    }

    private detachWakeListeners() {
        if (!this.wakeListenersAttached || typeof window === 'undefined') return;
        this.wakeListenersAttached = false;
        window.removeEventListener('online', this.onWake);
        window.removeEventListener('focus', this.onWake);
        document.removeEventListener('visibilitychange', this.onWake);
    }

    private emitLocal(event: string, data: any) {
        const list = this.listeners.get(event);
        if (list) {
            [...list].forEach(cb => {
                try {
                    cb(data);
                } catch (err) {
                    console.error(`WS listener error for ${event}:`, err);
                }
            });
        }
    }
}

export const createNativeSocket = (url: string) => {
    return new NativeSocketService(url);
};
