export interface UserBalances {
  chf?: number;
  eur?: number;
  usd?: number;
  gbp?: number;
}

export interface NotificationPreferences {
  email_updates?: boolean;
  push_notifications?: boolean;
  marketing_emails?: boolean;
}

export interface VextUser {
  id: string;
  notification_preferences?: NotificationPreferences;
  username: string;
  email?: string;
  profile_pic?: string | null;
  profile_picture?: string | null;
  elo?: number;
  xp?: number;
  level?: number;
  tokens?: number;
  currency?: string;
  balances?: UserBalances;
  games_owned?: number;
  bio?: string;
  status_message?: string;
  isAdmin?: boolean;
  is_verified?: boolean;
  created_at?: string;
}

export type FriendStatus = 'online' | 'offline' | 'in-game';

export interface Friend {
  id: string;
  username: string;
  profile_pic?: string | null;
  elo?: number;
  status: FriendStatus;
  current_game?: string | null;
  currentGame?: string | null;
  platform?: string | null;
  details?: string | null;
  playing_since?: string | null;
  is_bot?: boolean;
}

export interface FriendRequest {
  request_id: string;
  user_id: string;
  username: string;
  profile_pic?: string | null;
}

export interface UserSearchResult {
  id: string;
  username: string;
  profile_pic?: string | null;
  elo?: number;
  frame_url?: string | null;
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
  icon_url?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ChatMessage {
  id: string;
  from_user_id?: string;
  to_user_id?: string;
  from_username?: string;
  content: string;
  image_url?: string | null;
  audio_url?: string | null;
  audio_duration_ms?: number | null;
  sticker_id?: string | null;
  created_at: string;
  is_from_me?: boolean;
}

export interface GroupMessage {
  id: string;
  group_id: string;
  user: {
    id?: string;
    _id?: string;
    username: string;
    profile_pic?: string | null;
  };
  content: string;
  image_url?: string | null;
  audio_url?: string | null;
  audio_duration_ms?: number | null;
  sticker_id?: string | null;
  created_at: string;
}

export interface QrInspectedSession {
  challengeId: string;
  deviceName: string;
  platform: string;
  ipAddress: string;
  expiresAt: string;
  attemptsLeft: number;
}

/** How the phone proves the desktop sign-in after the QR scan. */
export type QrApproval =
  | { method: 'code'; code: string }
  | { method: 'passkey'; keyId: string; keySecret: string };

/** What a device needs to wait for the e-mail confirmation link to be clicked. */
export interface PendingVerification {
  email: string;
  verificationId?: string;
  pollSecret?: string;
}

export type VerificationStatus = 'pending' | 'verified' | 'expired' | 'claimed' | 'invalid';

export type GroupInviteStatus = 'pending' | 'accepted' | 'declined' | 'expired' | 'deleted';

export interface GroupInviteDetails {
  token: string;
  status: GroupInviteStatus;
  canRespond: boolean;
  isInviter: boolean;
  group: {
    id: string;
    name: string;
    description?: string;
    memberCount: number;
    icon_url?: string | null;
  } | null;
  inviter: {
    id: string;
    username: string;
    profile_pic?: string;
  };
  expiresAt: string;
}

export interface GroupInviteSendResult {
  success: boolean;
  invited: boolean;
  message: string;
  invite: {
    token: string;
    url: string;
    groupId: string;
    groupName: string;
    inviterId: string;
    inviteeId: string;
    status: GroupInviteStatus;
    expiresAt: string;
  };
  group: Group;
}
