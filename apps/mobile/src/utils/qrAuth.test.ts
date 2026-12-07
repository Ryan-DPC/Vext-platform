import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_API_URL,
  deriveWebSocketUrl,
  formatThreeThreeCode,
  getInitials,
  isCompleteSixDigitCode,
  normalizeServerUrl,
  normalizeSixDigits,
  parseQrLoginPayload,
  resolveAssetUrl,
  sortFriendsByPresence
} from './qrAuth';
import { Friend } from '../types/vext';

describe('mobile qrAuth utilities', () => {
  test('normalizeSixDigits and formatThreeThreeCode format 3 - 3 codes properly', () => {
    expect(normalizeSixDigits('482 - 915')).toBe('482915');
    expect(normalizeSixDigits('ab12cd345678')).toBe('123456');
    expect(formatThreeThreeCode('482915')).toBe('482 - 915');
    expect(formatThreeThreeCode('482')).toBe('482');
    expect(formatThreeThreeCode('4829')).toBe('482 - 9');
    expect(isCompleteSixDigitCode('482 - 915')).toBe(true);
    expect(isCompleteSixDigitCode('482 - 91')).toBe(false);
  });

  test('parseQrLoginPayload parses valid vext QR payloads and rejects invalid ones', () => {
    expect(parseQrLoginPayload('vext://qr-login?c=abc123def456')).toEqual({
      challengeId: 'abc123def456'
    });
    expect(parseQrLoginPayload('https://hoopslive.ch/vext/qr-login?challengeId=chal_99887766')).toEqual({
      challengeId: 'chal_99887766'
    });
    expect(parseQrLoginPayload('{"challengeId":"json_chal_12345"}')).toEqual({
      challengeId: 'json_chal_12345'
    });

    expect(parseQrLoginPayload('')).toBeNull();
    expect(parseQrLoginPayload('https://evil.example.com/login')).toBeNull();
    expect(parseQrLoginPayload('vext://qr-login?c=short')).toBeNull();
    expect(parseQrLoginPayload('random text')).toBeNull();
  });

  test('normalizeServerUrl and deriveWebSocketUrl handle trailing slashes and schemes', () => {
    expect(normalizeServerUrl('')).toBe(DEFAULT_API_URL);
    expect(normalizeServerUrl('https://hoopslive.ch/vext///')).toBe('https://hoopslive.ch/vext');
    expect(normalizeServerUrl('http://192.168.1.50:3000/')).toBe('http://192.168.1.50:3000');
    expect(deriveWebSocketUrl('https://hoopslive.ch/vext')).toBe('wss://hoopslive.ch/vext/ws');
    expect(deriveWebSocketUrl('http://192.168.1.50:3000')).toBe('ws://192.168.1.50:3000/ws');
  });

  test('resolveAssetUrl rewrites localhost:3001 and filters invalid placeholders', () => {
    expect(resolveAssetUrl('http://localhost:3001/storage/avatars/a.png', 'https://hoopslive.ch/vext')).toBe(
      'https://hoopslive.ch/vext/storage/avatars/a.png'
    );
    expect(resolveAssetUrl('/storage/avatars/b.png', 'https://hoopslive.ch/vext')).toBe(
      'https://hoopslive.ch/vext/storage/avatars/b.png'
    );
    expect(resolveAssetUrl('/assets/images/default.png', 'https://hoopslive.ch/vext')).toBeNull();
    expect(resolveAssetUrl(null, 'https://hoopslive.ch/vext')).toBeNull();
  });

  test('sortFriendsByPresence puts in-game first, then online, then offline alphabetically', () => {
    const list: Friend[] = [
      { id: '1', username: 'Zack#1000', status: 'offline' },
      { id: '2', username: 'Bob#2000', status: 'online' },
      { id: '3', username: 'Alice#3000', status: 'in-game', current_game: 'Breachline' },
      { id: '4', username: 'Adam#4000', status: 'online' }
    ];
    const sorted = sortFriendsByPresence(list);
    expect(sorted.map((f) => f.id)).toEqual(['3', '4', '2', '1']);
  });

  test('getInitials extracts clean two-letter initials without discriminator', () => {
    expect(getInitials('Ryan#1234')).toBe('RY');
    expect(getInitials('Dark Knight#9999')).toBe('DK');
    expect(getInitials('')).toBe('VX');
  });
});
