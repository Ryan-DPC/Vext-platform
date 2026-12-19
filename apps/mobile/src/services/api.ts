import {
  ChatMessage,
  Friend,
  FriendRequest,
  Group,
  GroupInviteDetails,
  GroupInviteSendResult,
  GroupMessage,
  NotificationPreferences,
  QrApproval,
  QrInspectedSession,
  UserSearchResult,
  VerificationStatus,
  VextUser
} from '../types/vext';
import { DEFAULT_API_URL, normalizeServerUrl } from '../utils/qrAuth';

export class ApiError extends Error {
  public readonly status: number;
  public readonly requiresVerification?: boolean;
  public readonly email?: string;
  /** Set with requiresVerification by servers that let this device wait for the e-mail link. */
  public readonly verificationId?: string;
  public readonly pollSecret?: string;
  /** Machine-readable error code sent by some routes (e.g. "wrong_current_password"). */
  public readonly code?: string;

  constructor(
    status: number,
    message: string,
    extra?: {
      requiresVerification?: boolean;
      email?: string;
      verificationId?: string;
      pollSecret?: string;
      code?: string;
    }
  ) {
    super(message);
    // Babel's class transform can break `instanceof` for subclasses of Error.
    Object.setPrototypeOf(this, ApiError.prototype);
    this.name = 'ApiError';
    this.status = status;
    this.requiresVerification = extra?.requiresVerification;
    this.email = extra?.email;
    this.verificationId = extra?.verificationId;
    this.pollSecret = extra?.pollSecret;
    this.code = extra?.code;
  }
}

/** Seconds left before a JWT expires (null when it cannot be read). */
export function secondsUntilExpiry(token: string, nowMs: number = Date.now()): number | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const payload = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload.exp === 'number' ? payload.exp - Math.floor(nowMs / 1000) : null;
  } catch {
    return null;
  }
}

class VextApiClient {
  private baseUrl: string = DEFAULT_API_URL;
  private token: string | null = null;
  private refreshToken: string | null = null;
  private inflightRefresh: Promise<string | null> | null = null;
  private onUnauthorized: (() => void) | null = null;
  private onSessionRenewed: ((token: string, refreshToken: string) => void) | null = null;

  setBaseUrl(url: string) {
    this.baseUrl = normalizeServerUrl(url);
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  setToken(token: string | null) {
    this.token = token;
  }

  setSession(token: string | null, refreshToken: string | null) {
    this.token = token;
    this.refreshToken = refreshToken;
  }

  /** Called with the new pair each time the access token is renewed, so it can be persisted. */
  setSessionRenewedHandler(handler: ((token: string, refreshToken: string) => void) | null) {
    this.onSessionRenewed = handler;
  }

  /**
   * Exchanges the refresh token for a new pair. Parallel callers share one request: the server
   * treats a second use of the same refresh token as theft and ends the session.
   */
  refreshSession(): Promise<string | null> {
    if (this.inflightRefresh) return this.inflightRefresh;
    const refreshToken = this.refreshToken;
    if (!refreshToken) return Promise.resolve(null);

    this.inflightRefresh = fetch(`${this.baseUrl}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken })
    })
      .then(async (res) => {
        const data: any = await res.json().catch(() => ({}));
        if (!res.ok || typeof data?.token !== 'string' || typeof data?.refreshToken !== 'string') return null;
        this.token = data.token;
        this.refreshToken = data.refreshToken;
        this.onSessionRenewed?.(data.token, data.refreshToken);
        return data.token as string;
      })
      .catch(() => null)
      .finally(() => {
        this.inflightRefresh = null;
      });
    return this.inflightRefresh;
  }

  /** Current access token, renewed first when less than a minute is left. */
  async getFreshToken(): Promise<string | null> {
    if (!this.token) return null;
    const left = secondsUntilExpiry(this.token);
    if (left !== null && left > 60) return this.token;
    return (await this.refreshSession()) ?? this.token;
  }

  /** Ends this device's session on the server (best effort). */
  async logout(): Promise<void> {
    const refreshToken = this.refreshToken;
    this.setSession(null, null);
    if (!refreshToken) return;
    await fetch(`${this.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken })
    }).catch(() => undefined);
  }

  setUnauthorizedHandler(handler: (() => void) | null) {
    this.onUnauthorized = handler;
  }

  private async request<T>(
    path: string,
    options: { method?: string; body?: unknown; skipAuth?: boolean; isRetry?: boolean } = {}
  ): Promise<T> {
    const url = `${this.baseUrl}/api${path}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };

    if (this.token && !options.skipAuth) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const res = await fetch(url, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined
    });

    const data: any = await res.json().catch(() => ({}));

    if (!res.ok) {
      if (res.status === 401 && !options.skipAuth && !path.startsWith('/auth/login')) {
        // Expired access token: renew it once and replay the request.
        if (!options.isRetry && (await this.refreshSession())) {
          return this.request<T>(path, { ...options, isRetry: true });
        }
        this.onUnauthorized?.();
      }
      throw new ApiError(res.status, data?.message || `Erreur réseau (${res.status})`, {
        requiresVerification: Boolean(data?.requiresVerification),
        email: typeof data?.email === 'string' ? data.email : undefined,
        verificationId: typeof data?.verificationId === 'string' ? data.verificationId : undefined,
        pollSecret: typeof data?.pollSecret === 'string' ? data.pollSecret : undefined,
        code: typeof data?.code === 'string' ? data.code : undefined
      });
    }

    return data as T;
  }

  /**
   * Sends a multipart request through XMLHttpRequest.
   * Expo replaces the global fetch with expo/fetch, which rejects React Native file
   * parts ({ uri, name, type }); XMLHttpRequest still uses the native networking layer.
   */
  private async uploadMultipart<T>(path: string, form: FormData, timeoutMs = 60000): Promise<T> {
    await this.getFreshToken();
    return this.sendMultipart<T>(path, form, timeoutMs);
  }

  private sendMultipart<T>(path: string, form: FormData, timeoutMs: number): Promise<T> {
    const url = `${this.baseUrl}/api${path}`;
    return new Promise<T>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.timeout = timeoutMs;
      if (this.token) xhr.setRequestHeader('Authorization', `Bearer ${this.token}`);

      xhr.onload = () => {
        let data: any = {};
        try {
          data = xhr.responseText ? JSON.parse(xhr.responseText) : {};
        } catch {
          data = {};
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data as T);
          return;
        }
        if (xhr.status === 401) this.onUnauthorized?.();
        reject(new ApiError(xhr.status, data?.message || `Erreur réseau (${xhr.status})`));
      };
      xhr.onerror = () => reject(new ApiError(0, 'Erreur réseau'));
      xhr.ontimeout = () => reject(new ApiError(0, "Délai d'envoi dépassé"));

      xhr.send(form);
    });
  }

  // Auth
  async login(identifier: string, password: string): Promise<{ token: string; refreshToken?: string; user: VextUser }> {
    const data = await this.request<{ success: boolean; token: string; refreshToken?: string; user: VextUser }>('/auth/login', {
      method: 'POST',
      body: { username: identifier.trim(), password },
      skipAuth: true
    });
    return { token: data.token, refreshToken: data.refreshToken, user: data.user };
  }

  async register(input: {
    username: string;
    tag: string;
    email: string;
    password: string;
  }): Promise<{
    requiresVerification: boolean;
    email: string;
    message: string;
    verificationId?: string;
    pollSecret?: string;
  }> {
    return await this.request('/auth/register', {
      method: 'POST',
      body: {
        username: input.username.trim(),
        tag: input.tag.trim(),
        email: input.email.trim().toLowerCase(),
        password: input.password
      },
      skipAuth: true
    });
  }

  /** Asks whether the e-mail link was clicked; returns a session once, when it was. */
  async verificationStatus(
    verificationId: string,
    pollSecret: string
  ): Promise<{ status: VerificationStatus; token?: string; refreshToken?: string; user?: VextUser }> {
    return await this.request('/auth/verification-status', {
      method: 'POST',
      body: { verificationId, pollSecret },
      skipAuth: true
    });
  }

  async resendVerificationLink(
    email: string
  ): Promise<{ success: boolean; message: string; alreadyVerified?: boolean }> {
    return await this.request('/auth/resend-code', {
      method: 'POST',
      body: { email: email.trim().toLowerCase(), purpose: 'email_verify' },
      skipAuth: true
    });
  }

  // QR sign-in on another device: scan, then confirm with the desktop's code or the passkey
  async inspectQrSession(challengeId: string): Promise<QrInspectedSession> {
    const data = await this.request<{ success: boolean; session: QrInspectedSession }>('/auth/qr/inspect', {
      method: 'POST',
      body: { challengeId }
    });
    return data.session;
  }

  async approveQrSession(challengeId: string, approval: QrApproval): Promise<void> {
    await this.request('/auth/qr/approve', {
      method: 'POST',
      body: { challengeId, ...approval }
    });
  }

  async enrollQrPasskey(password: string, label: string): Promise<{ keyId: string; keySecret: string }> {
    return await this.request<{ success: boolean; keyId: string; keySecret: string }>('/auth/qr/device-keys', {
      method: 'POST',
      body: { password, label }
    });
  }

  async rejectQrSession(challengeId: string): Promise<void> {
    await this.request('/auth/qr/reject', {
      method: 'POST',
      body: { challengeId }
    });
  }

  // Profile & Users
  async getMe(): Promise<VextUser> {
    const data = await this.request<any>('/users/me');
    return (data?.user || data) as VextUser;
  }

  /** Replaces the whole preferences object on the server: always send every field. */
  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.request('/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword }
    });
  }

  async updateNotificationPreferences(prefs: NotificationPreferences): Promise<void> {
    await this.request('/users/me', { method: 'PUT', body: { notification_preferences: prefs } });
  }

  // Push notifications
  async registerPushToken(token: string, platform: string, locale: string): Promise<void> {
    await this.request('/users/me/push-token', { method: 'POST', body: { token, platform, locale } });
  }

  async removePushToken(token: string): Promise<void> {
    await this.request('/users/me/push-token', { method: 'DELETE', body: { token } });
  }

  async searchUsers(query: string): Promise<UserSearchResult[]> {
    const clean = query.trim();
    if (!clean) return [];
    const data = await this.request<any>(`/users/search?q=${encodeURIComponent(clean)}`);
    if (Array.isArray(data)) return data as UserSearchResult[];
    if (Array.isArray(data?.users)) return data.users as UserSearchResult[];
    return [];
  }

  // Friends
  async getFriends(): Promise<Friend[]> {
    const data = await this.request<any>('/friends/list');
    const list = Array.isArray(data) ? data : Array.isArray(data?.friends) ? data.friends : [];
    return list.map((f: any) => ({
      ...f,
      currentGame: f.status === 'in-game' ? f.current_game || f.currentGame || null : null
    }));
  }

  async getFriendRequests(): Promise<FriendRequest[]> {
    const data = await this.request<any>('/friends/requests');
    return Array.isArray(data) ? data : Array.isArray(data?.requests) ? data.requests : [];
  }

  async sendFriendRequest(friendId: string): Promise<void> {
    await this.request('/friends/add', {
      method: 'POST',
      body: { friendId }
    });
  }

  async acceptFriendRequest(requestId: string): Promise<void> {
    await this.request('/friends/accept', {
      method: 'POST',
      body: { requestId }
    });
  }

  async rejectFriendRequest(requestId: string): Promise<void> {
    await this.request(`/friends/reject/${encodeURIComponent(requestId)}`, {
      method: 'POST',
      body: {}
    });
  }

  async removeFriend(friendId: string): Promise<void> {
    await this.request(`/friends/${encodeURIComponent(friendId)}`, {
      method: 'DELETE'
    });
  }

  // Direct Chat
  async getConversation(otherUserId: string): Promise<ChatMessage[]> {
    const data = await this.request<any>(`/chat/conversation/${encodeURIComponent(otherUserId)}`);
    if (Array.isArray(data)) return data as ChatMessage[];
    if (Array.isArray(data?.messages)) return data.messages as ChatMessage[];
    return [];
  }

  async sendMessage(toUserId: string, content: string): Promise<{ id: string; content: string }> {
    return await this.request('/chat/send', {
      method: 'POST',
      body: { toUserId, content }
    });
  }

  /** Uploads a local image (file URI from the picker) as a direct message. */
  async sendImageMessage(
    toUserId: string,
    image: { uri: string; mimeType: string; fileName: string },
    caption = ''
  ): Promise<ChatMessage> {
    const form = new FormData();
    form.append('toUserId', toUserId);
    // React Native's networking layer streams the file from its URI when the request is sent.
    form.append('image', { uri: image.uri, type: image.mimeType, name: image.fileName } as unknown as Blob);
    if (caption.trim()) form.append('caption', caption.trim());
    return await this.uploadMultipart<ChatMessage>('/chat/send-image', form);
  }

  /** Uploads a recorded voice note (file URI from the recorder) as a direct message. */
  async sendVoiceMessage(
    toUserId: string,
    audio: { uri: string; mimeType: string; fileName: string },
    durationMs: number
  ): Promise<ChatMessage> {
    const form = new FormData();
    form.append('toUserId', toUserId);
    form.append('durationMs', String(durationMs));
    form.append('audio', { uri: audio.uri, type: audio.mimeType, name: audio.fileName } as unknown as Blob);
    return await this.uploadMultipart<ChatMessage>('/chat/send-voice', form);
  }

  /** Sends a sticker from the built-in pack as a direct message. */
  async sendStickerMessage(toUserId: string, stickerId: string): Promise<ChatMessage> {
    return await this.request<ChatMessage>('/chat/send-sticker', {
      method: 'POST',
      body: { toUserId, stickerId }
    });
  }

  // Groups
  async getMyGroups(): Promise<Group[]> {
    const data = await this.request<any>('/groups/my-groups');
    return Array.isArray(data) ? (data as Group[]) : [];
  }

  async createGroup(name: string, description?: string): Promise<Group> {
    const data = await this.request<{ success: boolean; group: Group }>('/groups/create', {
      method: 'POST',
      body: { name: name.trim(), description: description?.trim() || undefined }
    });
    return data.group;
  }

  async getGroup(groupId: string): Promise<Group> {
    return await this.request<Group>(`/groups/${encodeURIComponent(groupId)}`);
  }

  async inviteGroupMember(groupId: string, friendId: string): Promise<GroupInviteSendResult> {
    return await this.request<GroupInviteSendResult>(
      `/groups/${encodeURIComponent(groupId)}/invite`,
      {
        method: 'POST',
        body: { friendId }
      }
    );
  }

  async getGroupInvite(token: string): Promise<GroupInviteDetails> {
    return await this.request<GroupInviteDetails>(`/groups/invites/${encodeURIComponent(token)}`);
  }

  async acceptGroupInvite(
    token: string
  ): Promise<{ success: boolean; status: 'accepted'; group: Group }> {
    return await this.request<{ success: boolean; status: 'accepted'; group: Group }>(
      `/groups/invites/${encodeURIComponent(token)}/accept`,
      {
        method: 'POST',
        body: {}
      }
    );
  }

  async declineGroupInvite(token: string): Promise<{ success: boolean; status: 'declined' }> {
    return await this.request<{ success: boolean; status: 'declined' }>(
      `/groups/invites/${encodeURIComponent(token)}/decline`,
      {
        method: 'POST',
        body: {}
      }
    );
  }

  async leaveGroup(groupId: string): Promise<void> {
    await this.request(`/groups/${encodeURIComponent(groupId)}/leave`, {
      method: 'POST',
      body: {}
    });
  }

  async deleteGroup(groupId: string): Promise<void> {
    await this.request(`/groups/${encodeURIComponent(groupId)}`, {
      method: 'DELETE'
    });
  }

  async sendGroupMessage(groupId: string, content: string): Promise<GroupMessage> {
    return await this.request<GroupMessage>(`/groups/${encodeURIComponent(groupId)}/messages`, {
      method: 'POST',
      body: { content }
    });
  }

  /** Uploads a local image as a group message. */
  async sendGroupImageMessage(
    groupId: string,
    image: { uri: string; mimeType: string; fileName: string },
    caption = ''
  ): Promise<GroupMessage> {
    const form = new FormData();
    form.append('image', { uri: image.uri, type: image.mimeType, name: image.fileName } as unknown as Blob);
    if (caption.trim()) form.append('caption', caption.trim());
    return await this.uploadMultipart<GroupMessage>(`/groups/${encodeURIComponent(groupId)}/messages/image`, form);
  }

  /** Uploads a recorded voice note as a group message. */
  async sendGroupVoiceMessage(
    groupId: string,
    audio: { uri: string; mimeType: string; fileName: string },
    durationMs: number
  ): Promise<GroupMessage> {
    const form = new FormData();
    form.append('durationMs', String(durationMs));
    form.append('audio', { uri: audio.uri, type: audio.mimeType, name: audio.fileName } as unknown as Blob);
    return await this.uploadMultipart<GroupMessage>(`/groups/${encodeURIComponent(groupId)}/messages/voice`, form);
  }

  /** Sends a sticker from the built-in pack as a group message. */
  async sendGroupStickerMessage(groupId: string, stickerId: string): Promise<GroupMessage> {
    return await this.request<GroupMessage>(`/groups/${encodeURIComponent(groupId)}/messages/sticker`, {
      method: 'POST',
      body: { stickerId }
    });
  }

  async getGroupMessages(groupId: string): Promise<GroupMessage[]> {
    const data = await this.request<any>(`/groups/${encodeURIComponent(groupId)}/messages`);
    return Array.isArray(data) ? (data as GroupMessage[]) : [];
  }
}

export const apiClient = new VextApiClient();
