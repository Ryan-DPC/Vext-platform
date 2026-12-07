import { Friend } from '../types/vext';

export const DEFAULT_API_URL = 'https://hoopslive.ch/vext';

export function normalizeSixDigits(raw: string): string {
  return String(raw || '').replace(/\D/g, '').slice(0, 6);
}

export function isCompleteSixDigitCode(raw: string): boolean {
  return normalizeSixDigits(raw).length === 6;
}

export function formatThreeThreeCode(raw: string): string {
  const digits = normalizeSixDigits(raw);
  if (digits.length <= 3) return digits;
  return `${digits.slice(0, 3)} - ${digits.slice(3, 6)}`;
}

export function parseQrLoginPayload(raw: string): { challengeId: string } | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;

  // Accept vext://qr-login?c=<challengeId> or https://.../qr-login?c=<challengeId>
  if (/^(vext|https?):\/\//i.test(trimmed)) {
    const match = trimmed.match(/[?&](?:c|challengeId)=([^&#]+)/i);
    if (!match || !match[1]) return null;
    try {
      const challengeId = decodeURIComponent(match[1]).trim();
      return /^[a-zA-Z0-9_-]{8,128}$/.test(challengeId) ? { challengeId } : null;
    } catch {
      return null;
    }
  }

  // Also tolerate JSON payload { type: 'vext-qr-login', challengeId }
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { challengeId?: unknown; c?: unknown };
      const id = typeof parsed.challengeId === 'string' ? parsed.challengeId : typeof parsed.c === 'string' ? parsed.c : '';
      return /^[a-zA-Z0-9_-]{8,128}$/.test(id.trim()) ? { challengeId: id.trim() } : null;
    } catch {
      return null;
    }
  }

  return null;
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return DEFAULT_API_URL;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return withProto.replace(/\/+$/, '');
}

export function deriveWebSocketUrl(apiBaseUrl: string): string {
  const cleanBase = normalizeServerUrl(apiBaseUrl);
  const wsBase = cleanBase.replace(/^http/i, 'ws');
  return `${wsBase}/ws`;
}

export function resolveAssetUrl(url: string | null | undefined, serverBaseUrl: string): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed.includes('placeholder') || trimmed.includes('/assets/')) {
    return null;
  }
  if (trimmed.startsWith('http://localhost:3001')) {
    return trimmed.replace('http://localhost:3001', normalizeServerUrl(serverBaseUrl));
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) {
    return `${normalizeServerUrl(serverBaseUrl)}${trimmed}`;
  }
  return trimmed;
}

const STATUS_PRIORITY: Record<Friend['status'], number> = {
  'in-game': 0,
  online: 1,
  offline: 2
};

export function sortFriendsByPresence(friends: Friend[]): Friend[] {
  return [...friends].sort((a, b) => {
    const pA = STATUS_PRIORITY[a.status] ?? 3;
    const pB = STATUS_PRIORITY[b.status] ?? 3;
    if (pA !== pB) return pA - pB;
    return a.username.localeCompare(b.username, 'fr', { sensitivity: 'base' });
  });
}

export function getInitials(username: string | null | undefined): string {
  const clean = String(username || '').split('#')[0]?.trim() || '';
  if (!clean) return 'VX';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}
