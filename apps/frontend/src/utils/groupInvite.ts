import axios from 'axios';
import type { Group } from '../stores/groupStore';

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

export interface ParsedGroupInviteLink {
    token: string;
    url: string;
    prefixText: string;
}

const GROUP_INVITE_URL_RE = /(?:https?:\/\/[^\s"'<>]+?(?:\/#)?|vext:\/)\/groups\/invite\/([A-Za-z0-9_-]{8,64})(?=$|[\s"'<>?#.,!?;:)])/i;

export function parseGroupInviteLink(content: string | null | undefined): ParsedGroupInviteLink | null {
    if (!content || !content.includes('/groups/invite/')) {
        return null;
    }
    const match = GROUP_INVITE_URL_RE.exec(content);
    if (!match || !match[1]) {
        return null;
    }
    const url = match[0];
    const token = match[1];
    const start = match.index;
    const before = content.slice(0, start).trim();
    const after = content.slice(start + url.length).trim();
    const prefixText = [before, after].filter(Boolean).join(' ');
    return { token, url, prefixText };
}

export async function fetchGroupInvite(token: string): Promise<GroupInviteDetails> {
    const response = await axios.get<GroupInviteDetails>(`/groups/invites/${encodeURIComponent(token)}`);
    return response.data;
}

const INVITE_CACHE_TTL_MS = 30_000;
const inviteCache = new Map<string, { at: number; value: Promise<GroupInviteDetails> }>();

/**
 * Loads an invitation once per token for a short while, so a conversation that renders
 * the same invite card several times (re-renders, popup and full view) hits the API once.
 */
export function fetchGroupInviteCached(token: string): Promise<GroupInviteDetails> {
    const cached = inviteCache.get(token);
    if (cached && Date.now() - cached.at < INVITE_CACHE_TTL_MS) {
        return cached.value;
    }
    const value = fetchGroupInvite(token);
    inviteCache.set(token, { at: Date.now(), value });
    value.catch(() => inviteCache.delete(token));
    return value;
}

/** Stores the latest known state of an invitation after the user answered it. */
export function rememberGroupInvite(invite: GroupInviteDetails): GroupInviteDetails {
    inviteCache.set(invite.token, { at: Date.now(), value: Promise.resolve(invite) });
    return invite;
}

/** Test helper: forgets every cached invitation. */
export function clearGroupInviteCache(): void {
    inviteCache.clear();
}

export async function acceptGroupInvite(
    token: string
): Promise<{ success: boolean; status: 'accepted'; group: Group }> {
    const response = await axios.post<{ success: boolean; status: 'accepted'; group: Group }>(
        `/groups/invites/${encodeURIComponent(token)}/accept`
    );
    return response.data;
}

export async function declineGroupInvite(
    token: string
): Promise<{ success: boolean; status: 'declined' }> {
    const response = await axios.post<{ success: boolean; status: 'declined' }>(
        `/groups/invites/${encodeURIComponent(token)}/decline`
    );
    return response.data;
}
