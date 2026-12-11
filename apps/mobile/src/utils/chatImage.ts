/** Must match MAX_CHAT_IMAGE_BYTES in the backend chat routes. */
export const MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024;

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp'
};

export interface PickedAsset {
  uri: string;
  mimeType?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
}

export interface ChatImageUpload {
  uri: string;
  mimeType: string;
  fileName: string;
}

export type ChatImageCheck =
  | { ok: true; image: ChatImageUpload }
  | { ok: false; reason: 'format' | 'size' };

/**
 * Checks a picked asset before upload and normalizes its metadata.
 * The backend re-validates the real format from the file bytes.
 */
export function prepareChatImage(asset: PickedAsset): ChatImageCheck {
  const mimeType = (asset.mimeType || '').toLowerCase();
  const extension = EXTENSION_BY_MIME[mimeType];
  if (!extension) return { ok: false, reason: 'format' };
  if (typeof asset.fileSize === 'number' && asset.fileSize > MAX_CHAT_IMAGE_BYTES) {
    return { ok: false, reason: 'size' };
  }
  return {
    ok: true,
    image: {
      uri: asset.uri,
      mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
      fileName: `photo.${extension}`
    }
  };
}
