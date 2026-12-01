import { S3Client } from 'bun';

/**
 * Service de stockage objet Cloudflare R2 (compatible S3 via Bun.S3Client).
 * Quand les variables R2_* ne sont pas renseignées, toutes les méthodes
 * retournent proprement `false` / `null` afin de laisser le VPS gérer les fichiers.
 */

function getR2Config() {
    const accountId = process.env.R2_ACCOUNT_ID?.trim() || '';
    const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() || '';
    const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() || '';
    const bucket = process.env.R2_BUCKET?.trim() || '';
    const publicUrl = process.env.R2_PUBLIC_URL?.trim() || '';

    return { accountId, accessKeyId, secretAccessKey, bucket, publicUrl };
}

export function isR2Enabled(): boolean {
    const { accountId, accessKeyId, secretAccessKey, bucket, publicUrl } = getR2Config();
    return Boolean(accountId && accessKeyId && secretAccessKey && bucket && publicUrl);
}

export function getR2PublicUrl(key: string): string | null {
    if (!isR2Enabled()) return null;
    const { publicUrl } = getR2Config();
    return `${publicUrl.replace(/\/+$/, '')}/${key.replace(/^\/+/, '')}`;
}

function createR2Client(): S3Client {
    const { accountId, accessKeyId, secretAccessKey, bucket } = getR2Config();
    return new S3Client({
        accessKeyId,
        secretAccessKey,
        bucket,
        endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
        region: 'auto'
    });
}

export async function uploadToR2(
    key: string,
    data: Blob | Buffer | Uint8Array | ArrayBuffer,
    contentType?: string
): Promise<string | null> {
    if (!isR2Enabled()) return null;

    const normalizedKey = key.replace(/^\/+/, '');
    const client = createR2Client();
    await client.write(
        normalizedKey,
        data,
        contentType ? { type: contentType } : undefined
    );

    return getR2PublicUrl(normalizedKey);
}
