/** Must match MAX_VOICE_DURATION_MS in the backend chat routes. */
export const MAX_VOICE_DURATION_MS = 2 * 60 * 1000;
/** Shorter recordings are treated as accidental taps and discarded. */
export const MIN_VOICE_DURATION_MS = 500;

/** Formats milliseconds as m:ss. */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/** Clamps a measured duration to what the server accepts (whole milliseconds, 1 ms to 2 min). */
export function clampVoiceDuration(ms: number): number {
  return Math.max(1, Math.min(MAX_VOICE_DURATION_MS, Math.round(ms)));
}
