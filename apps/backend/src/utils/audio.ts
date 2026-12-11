export type AudioExtension = 'webm' | 'ogg' | 'm4a' | 'mp3';

/**
 * Detects the real audio container from its magic bytes.
 * Covers what MediaRecorder (WebM/Ogg/MP4) and mobile recorders (M4A) produce.
 */
export function detectAudioExt(b: Uint8Array): AudioExtension | null {
    if (b.length > 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm';
    if (b.length > 4 && b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return 'ogg';
    // ISO base media (MP4/M4A): "ftyp" box at offset 4.
    if (b.length > 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'm4a';
    if (b.length > 3 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'mp3';
    if (b.length > 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'mp3';
    return null;
}
