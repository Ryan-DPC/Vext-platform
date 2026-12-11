import { describe, expect, test } from 'bun:test';
import { clampVoiceDuration, formatDuration, MAX_VOICE_DURATION_MS } from './chatVoice';

describe('formatDuration', () => {
  test('formats as m:ss', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(4_400)).toBe('0:04');
    expect(formatDuration(65_000)).toBe('1:05');
  });
});

describe('clampVoiceDuration', () => {
  test('keeps durations within what the server accepts', () => {
    expect(clampVoiceDuration(0)).toBe(1);
    expect(clampVoiceDuration(1234.6)).toBe(1235);
    expect(clampVoiceDuration(MAX_VOICE_DURATION_MS + 900)).toBe(MAX_VOICE_DURATION_MS);
  });
});
