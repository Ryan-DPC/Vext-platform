import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'fs';
import path from 'path';
import { DEFAULT_AVATAR_FILES, defaultAvatarUrl, pickDefaultAvatarUrl, repairDefaultAvatarUrl } from './defaultAvatar';

const PUBLIC_AVATARS_DIR = path.resolve(import.meta.dir, '../../../public/avatars');
const originalBackendUrl = process.env.BACKEND_URL;

afterEach(() => {
    if (originalBackendUrl === undefined) delete process.env.BACKEND_URL;
    else process.env.BACKEND_URL = originalBackendUrl;
});

describe('default avatar of new accounts', () => {
    test('every default avatar file is shipped in public/avatars', () => {
        for (const file of DEFAULT_AVATAR_FILES) {
            expect(fs.existsSync(path.join(PUBLIC_AVATARS_DIR, file))).toBe(true);
        }
    });

    test('the URL points to the static /public/avatars route of the backend', () => {
        process.env.BACKEND_URL = 'https://hoopslive.ch/vext/';
        expect(defaultAvatarUrl('avatar_blue.svg')).toBe('https://hoopslive.ch/vext/public/avatars/avatar_blue.svg');
    });

    test('a random pick always returns one of the shipped avatars', () => {
        process.env.BACKEND_URL = 'https://hoopslive.ch/vext';
        for (const r of [0, 0.34, 0.67, 0.999999, 1]) {
            const url = pickDefaultAvatarUrl(() => r);
            const file = url.split('/').pop()!;
            expect(url.startsWith('https://hoopslive.ch/vext/public/avatars/')).toBe(true);
            expect(DEFAULT_AVATAR_FILES).toContain(file as any);
        }
    });

    test('the bundled avatar is served by the static plugin under /public/avatars', async () => {
        const { Elysia } = await import('elysia');
        const { staticPlugin } = await import('@elysiajs/static');
        const app = new Elysia().use(await staticPlugin({ assets: path.resolve(import.meta.dir, '../../../public'), prefix: '/public' }));
        await app.modules;
        const res = await app.handle(new Request('http://localhost/public/avatars/avatar_green.svg'));
        expect(res.status).toBe(200);
        expect(await res.text()).toContain('<svg');
    });
});

describe('repair of broken default avatars', () => {
    test('a legacy URL without /public/avatars is rewritten with the same file', () => {
        process.env.BACKEND_URL = 'https://hoopslive.ch/vext';
        expect(repairDefaultAvatarUrl('https://hoopslive.ch/vext/avatar_red.svg'))
            .toBe('https://hoopslive.ch/vext/public/avatars/avatar_red.svg');
        expect(repairDefaultAvatarUrl('https://hoopslive.ch/vext/storage/avatars/avatar_blue.svg'))
            .toBe('https://hoopslive.ch/vext/public/avatars/avatar_blue.svg');
    });

    test('a missing avatar gets a default one', () => {
        expect(repairDefaultAvatarUrl(null)).toContain('/public/avatars/avatar_');
        expect(repairDefaultAvatarUrl('')).toContain('/public/avatars/avatar_');
    });

    test('valid and uploaded avatars are left untouched', () => {
        expect(repairDefaultAvatarUrl('https://hoopslive.ch/vext/public/avatars/avatar_blue.svg')).toBeNull();
        expect(repairDefaultAvatarUrl('https://hoopslive.ch/vext/storage/avatars/3f2a.png')).toBeNull();
        expect(repairDefaultAvatarUrl('https://res.cloudinary.com/demo/image/upload/me.jpg')).toBeNull();
    });
});
