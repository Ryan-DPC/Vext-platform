import { deriveWebSocketUrl } from '../utils/qrAuth';

type EventListener = (data: any) => void;
type ConnectionListener = (connected: boolean) => void;

class MobileSocketService {
  private ws: WebSocket | null = null;
  private baseUrl: string = '';
  private token: string | null = null;
  private tokenProvider: (() => Promise<string | null>) | null = null;
  private shouldReconnect = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Map<string, Set<EventListener>>();
  private connectionListeners = new Set<ConnectionListener>();
  public isConnected = false;

  /** Supplies a valid access token before each reconnection (the first one expires after 15 minutes). */
  setTokenProvider(provider: (() => Promise<string | null>) | null) {
    this.tokenProvider = provider;
  }

  connect(apiBaseUrl: string, token: string) {
    const targetUrl = deriveWebSocketUrl(apiBaseUrl);
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) &&
      this.baseUrl === targetUrl &&
      this.token === token
    ) {
      return;
    }

    this.disconnect();
    this.baseUrl = targetUrl;
    this.token = token;
    this.shouldReconnect = true;
    this.openSocket();
  }

  private openSocket() {
    if (!this.token || !this.baseUrl) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const sep = this.baseUrl.includes('?') ? '&' : '?';
    const fullUrl = `${this.baseUrl}${sep}token=${encodeURIComponent(this.token)}`;

    try {
      this.ws = new WebSocket(fullUrl);
    } catch {
      this.setConnected(false);
      return;
    }

    this.ws.onopen = () => {
      this.reconnectAttempts = 0;
      this.setConnected(true);
    };

    this.ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(String(event.data));
        if (parsed && typeof parsed.type === 'string') {
          this.dispatch(parsed.type, parsed.data);
        }
      } catch {
        // ignore malformed frames
      }
    };

    this.ws.onclose = () => {
      this.setConnected(false);
      if (this.shouldReconnect && this.token) {
        const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 30000);
        this.reconnectAttempts += 1;
        this.reconnectTimer = setTimeout(async () => {
          this.reconnectTimer = null;
          if (this.tokenProvider) {
            this.token = (await this.tokenProvider().catch(() => null)) ?? this.token;
          }
          if (this.shouldReconnect) this.openSocket();
        }, delay);
      }
    };

    this.ws.onerror = () => {
      this.setConnected(false);
    };
  }

  disconnect() {
    this.shouldReconnect = false;
    this.reconnectAttempts = 0;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore close errors
      }
      this.ws = null;
    }
    this.setConnected(false);
  }

  private setConnected(connected: boolean) {
    this.isConnected = connected;
    this.connectionListeners.forEach((cb) => cb(connected));
  }

  onConnectionChange(cb: ConnectionListener): () => void {
    this.connectionListeners.add(cb);
    cb(this.isConnected);
    return () => {
      this.connectionListeners.delete(cb);
    };
  }

  on(event: string, listener: EventListener): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return () => {
      this.off(event, listener);
    };
  }

  off(event: string, listener: EventListener) {
    const set = this.listeners.get(event);
    if (!set) return;
    set.delete(listener);
    if (set.size === 0) {
      this.listeners.delete(event);
    }
  }

  private dispatch(event: string, data: unknown) {
    const set = this.listeners.get(event);
    if (!set) return;
    set.forEach((cb) => cb(data));
  }

  emit(event: string, data?: unknown): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: event, data }));
      return true;
    }
    return false;
  }

  sendChatMessage(toUserId: string, content: string): boolean {
    return this.emit('chat:send-message', { toUserId, content });
  }

  sendChatTyping(toUserId: string): boolean {
    return this.emit('chat:typing', { toUserId });
  }

  sendChatStopTyping(toUserId: string): boolean {
    return this.emit('chat:stop-typing', { toUserId });
  }

  joinGroup(groupId: string): boolean {
    return this.emit('group:join', { groupId });
  }

  leaveGroup(groupId: string): boolean {
    return this.emit('group:leave', { groupId });
  }

  sendGroupMessage(groupId: string, content: string): boolean {
    return this.emit('group:send-message', { groupId, content });
  }

  sendGroupTyping(groupId: string): boolean {
    return this.emit('group:typing', { groupId });
  }

  sendGroupStopTyping(groupId: string): boolean {
    return this.emit('group:stop-typing', { groupId });
  }
}

export const mobileSocket = new MobileSocketService();
