import { ref } from 'vue';
import { getFreshAccessToken } from '../utils/authSession';

export const wsConnected = ref(false);

type Listener = (data: any) => void;

export class NativeSocketService {
    private ws: WebSocket | null = null;
    private url: string;
    private baseReconnectInterval: number = 1000;
    private maxReconnectInterval: number = 30000;
    private reconnectAttempts: number = 0;
    private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    private shouldReconnect: boolean = true;
    public isConnected: boolean = false;
    public id: string = '';
    private listeners: Map<string, Listener[]> = new Map();

    constructor(url: string) {
        this.url = url;
    }

    public connect(token?: string) {
        if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
            console.log('⚠️ WS already connected or connecting, skipping...');
            return;
        }

        this.shouldReconnect = true;
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }

        let wsUrl = this.url;
        if (token) {
            const separator = wsUrl.includes('?') ? '&' : '?';
            wsUrl = `${wsUrl}${separator}token=${token}`;
        }

        try {
            this.ws = new WebSocket(wsUrl);
        } catch (e) {
            console.error('Invalid WebSocket URL:', wsUrl);
            return;
        }

        this.ws.onopen = () => {
            console.log('✅ WS Connected');
            this.isConnected = true;
            wsConnected.value = true;
            this.reconnectAttempts = 0;
            this.emitLocal('connect', null);
        };

        this.ws.onmessage = (event) => {
            try {
                const message = JSON.parse(event.data);
                if (message.type) {
                    this.emitLocal(message.type, message.data);
                }
            } catch (e) {
                console.error('WS Parse Error:', e);
            }
        };

        this.ws.onclose = () => {
            console.log('❌ WS Disconnected');
            this.isConnected = false;
            wsConnected.value = false;
            this.emitLocal('disconnect', null);
            if (this.shouldReconnect) {
                const delay = Math.min(
                    this.baseReconnectInterval * Math.pow(2, this.reconnectAttempts),
                    this.maxReconnectInterval
                );
                this.reconnectAttempts += 1;
                this.reconnectTimer = setTimeout(async () => {
                    this.reconnectTimer = null;
                    // The first token may have expired meanwhile: reconnect with a fresh one.
                    const freshToken = token ? (await getFreshAccessToken()) ?? token : undefined;
                    if (this.shouldReconnect) this.connect(freshToken);
                }, delay);
            }
        };

        this.ws.onerror = (error) => {
            console.error('WS Error:', error);
            this.emitLocal('connect_error', error);
        };
    }

    public disconnect() {
        this.shouldReconnect = false;
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        this.reconnectAttempts = 0;
        this.isConnected = false;
        wsConnected.value = false;
        if (this.ws) {
            this.ws.close();
            this.ws = null;
        }
    }

    public emit(event: string, data?: any) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            const message = JSON.stringify({ type: event, data });
            this.ws.send(message);
        } else {
            console.warn('WS not connected, cannot emit:', event);
        }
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

    public close() {
        this.disconnect();
    }
}

export const createNativeSocket = (url: string) => {
    return new NativeSocketService(url);
};
