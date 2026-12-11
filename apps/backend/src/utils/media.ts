import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';

export type ImageExtension = 'png' | 'jpg' | 'gif' | 'webp';

/**
 * Detects the real image format from its magic bytes.
 * Neither the client file name nor its declared MIME type is trusted.
 * SVG is deliberately unsupported: it can carry scripts.
 */
export function detectImageExt(b: Uint8Array): ImageExtension | null {
    if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
    if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
    if (b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'gif';
    if (
        b.length > 12 &&
        b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
        b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
    ) return 'webp';
    return null;
}

/** Public base URL of the storage folder (served by Caddy under /vext/storage). */
export function storagePublicBase(): string {
    return (process.env.STORAGE_PUBLIC_URL || `${process.env.BACKEND_URL || ''}/storage`).replace(/\/$/, '');
}

/**
 * Writes an already validated media file under STORAGE_PATH/<folder> with a random,
 * server-generated name and returns its public URL.
 */
export async function storeMediaFile(folder: string, bytes: Uint8Array, ext: string): Promise<string> {
    const dir = path.resolve(process.env.STORAGE_PATH || './storage', folder);
    fs.mkdirSync(dir, { recursive: true });
    const name = `${randomUUID()}.${ext}`;
    await Bun.write(path.join(dir, name), bytes);
    return `${storagePublicBase()}/${folder}/${name}`;
}

/** Deletes a file previously stored by storeMediaFile, given its public URL. */
export function deleteStoredMediaFile(folder: string, publicUrl: string): void {
    const prefix = `${storagePublicBase()}/${folder}/`;
    if (!publicUrl.startsWith(prefix)) return;
    const name = path.basename(publicUrl.slice(prefix.length));
    const file = path.resolve(process.env.STORAGE_PATH || './storage', folder, name);
    fs.promises.unlink(file).catch(() => undefined);
}
