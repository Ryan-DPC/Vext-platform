import { describe, expect, test } from 'bun:test';
import { MAX_CHAT_IMAGE_BYTES, prepareChatImage } from './chatImage';

describe('prepareChatImage', () => {
  test('accepts a JPEG and normalizes its metadata', () => {
    const result = prepareChatImage({ uri: 'file:///a.JPG', mimeType: 'image/jpg', fileName: 'IMG_1.JPG', fileSize: 1000 });
    expect(result).toEqual({ ok: true, image: { uri: 'file:///a.JPG', mimeType: 'image/jpeg', fileName: 'photo.jpg' } });
  });

  test('accepts PNG, GIF and WebP', () => {
    for (const mimeType of ['image/png', 'image/gif', 'image/webp']) {
      expect(prepareChatImage({ uri: 'file:///x', mimeType }).ok).toBe(true);
    }
  });

  test('rejects HEIC, SVG and unknown types', () => {
    for (const mimeType of ['image/heic', 'image/svg+xml', undefined, null]) {
      expect(prepareChatImage({ uri: 'file:///x', mimeType })).toEqual({ ok: false, reason: 'format' });
    }
  });

  test('rejects images over the size limit', () => {
    const result = prepareChatImage({ uri: 'file:///x', mimeType: 'image/png', fileSize: MAX_CHAT_IMAGE_BYTES + 1 });
    expect(result).toEqual({ ok: false, reason: 'size' });
  });
});
