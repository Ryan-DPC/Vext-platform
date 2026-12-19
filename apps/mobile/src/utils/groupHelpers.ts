import { Friend, FriendStatus, Group, GroupMember } from '../types/vext';

export interface TypingParticipant {
  userId: string;
  username: string;
}

export interface TypingLabelFormatters {
  typingOne: (name: string) => string;
  typingTwo: (first: string, second: string) => string;
  typingMany: (first: string, count: number) => string;
}

export function displayShortUsername(username: string): string {
  const hash = username.indexOf('#');
  const trimmed = (hash >= 0 ? username.slice(0, hash) : username).trim();
  return trimmed || username;
}

export function sortGroupMembers(members: GroupMember[], ownerId: string): GroupMember[] {
  const rank = (m: GroupMember): number => {
    if (m.id === ownerId) return 0;
    const online = m.status ? m.status !== 'offline' : Boolean(m.is_online);
    return online ? 1 : 2;
  };
  return [...members].sort(
    (a, b) => rank(a) - rank(b) || a.username.localeCompare(b.username)
  );
}

export function getInvitableFriends(friends: Friend[], members: GroupMember[]): Friend[] {
  const memberIds = new Set(members.map((m) => String(m.id)));
  return friends.filter((f) => !memberIds.has(String(f.id)));
}

export function formatTypingLabel(
  users: TypingParticipant[],
  labels: TypingLabelFormatters
): string | null {
  const names = users
    .map((u) => displayShortUsername(u.username || '').trim())
    .filter(Boolean);
  if (names.length === 0) return null;
  if (names.length === 1) return labels.typingOne(names[0]);
  if (names.length === 2) return labels.typingTwo(names[0], names[1]);
  return labels.typingMany(names[0], names.length - 1);
}

export function upsertGroupInList(groups: Group[], group: Group): Group[] {
  const idx = groups.findIndex((g) => g.id === group.id);
  if (idx !== -1) {
    return groups.map((g, i) => (i === idx ? group : g));
  }
  return [group, ...groups];
}

export function updateMemberPresenceInGroups(
  groups: Group[],
  userId: string,
  status: FriendStatus,
  gameName?: string | null
): Group[] {
  if (!userId) return groups;
  const targetId = String(userId);
  return groups.map((group) => {
    if (!group.members.some((m) => String(m.id) === targetId)) {
      return group;
    }
    return {
      ...group,
      members: group.members.map((m) =>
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
}

export interface ParsedGroupInviteLink {
  token: string;
  url: string;
  prefixText: string;
}

const GROUP_INVITE_URL_RE =
  /(?:https?:\/\/[^\s"'<>]+?(?:\/#)?|vext:\/)\/groups\/invite\/([A-Za-z0-9_-]{8,64})(?=$|[\s"'<>?#.,!?;:)])/i;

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
