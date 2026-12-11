import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { createHmac } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as database from '@vext/database';

// Same secret as the other route tests: the config/jwt module is shared across the test process.
const SECRET = 'test-secret-'.padEnd(40, 'x');
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(payload: unknown) {
    const h = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`;
    return `${h}.${createHmac('sha256', SECRET).update(h).digest('base64url')}`;
}

const SENDER_ID = '0000000000000000000000a1';
const RECIPIENT_ID = '0000000000000000000000b2';
const sender = token({ id: SENDER_ID, username: 'sender#0001', isAdmin: false });

const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00];
const png = (size = PNG_HEADER.length) => {
    const bytes = new Uint8Array(size);
    bytes.set(PNG_HEADER);
    return new File([bytes], 'photo.png', { type: 'image/png' });
};

let app: any;
let wsRelay: typeof import('../../services/wsRelay');
let ChatService: typeof import('./chat.service').ChatService;
let storageDir: string;

beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vext-chat-images-'));
    process.env.STORAGE_PATH = storageDir;
    process.env.STORAGE_PUBLIC_URL = 'https://cdn.test/storage';
    // Imported after JWT_SECRET is set: config/jwt validates it at load time.
    wsRelay = await import('../../services/wsRelay');
    ChatService = (await import('./chat.service')).ChatService;
    app = (await import('./chat.routes')).chatRoutes;
});

afterAll(() => {
    fs.rmSync(storageDir, { recursive: true, force: true });
});

const send = (fields: Record<string, string | File>, tok: string | null = sender) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    const headers: Record<string, string> = {};
    if (tok) headers.Authorization = `Bearer ${tok}`;
    return app.handle(new Request('http://localhost/api/chat/send-image', { method: 'POST', headers, body: form }));
};

const storedFiles = () => {
    const dir = path.join(storageDir, 'chat');
    return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
};

describe('chat image upload: rejected before any storage', () => {
    test('without token => 401', async () => {
        const res = await send({ toUserId: RECIPIENT_ID, image: png() }, null);
        expect(res.status).toBe(401);
    });

    test('a non-image file named .png is rejected', async () => {
        const evil = new File([new TextEncoder().encode('<svg onload="alert(1)"/>')], 'evil.png', { type: 'image/png' });
        const res = await send({ toUserId: RECIPIENT_ID, image: evil });
        expect(res.status).toBe(400);
        expect(storedFiles()).toHaveLength(0);
    });

    test('an oversized image is rejected', async () => {
        const res = await send({ toUserId: RECIPIENT_ID, image: png(5 * 1024 * 1024 + 1) });
        expect(res.status).toBe(413);
        expect(storedFiles()).toHaveLength(0);
    });

    test('an invalid recipient is rejected', async () => {
        expect((await send({ toUserId: '{"$gt":""}', image: png() })).status).toBe(400);
        expect((await send({ toUserId: SENDER_ID, image: png() })).status).toBe(400);
    });

    test('a missing image is rejected', async () => {
        expect((await send({ toUserId: RECIPIENT_ID })).status).toBe(400);
    });

    test('a too long caption is rejected', async () => {
        const res = await send({ toUserId: RECIPIENT_ID, image: png(), caption: 'x'.repeat(1001) });
        expect(res.status).toBe(400);
    });
});

describe('chat image upload: success', () => {
    test('stores the image under a server-generated name and relays it live', async () => {
        const saveSpy = spyOn(ChatService, 'sendImageMessage').mockImplementation(
            async (_from: string, _to: string, imageUrl: string, caption: string = '') => ({
                id: '0000000000000000000000c3',
                content: caption.trim(),
                image_url: imageUrl,
                created_at: new Date()
            })
        );
        const relaySpy = spyOn(wsRelay, 'relayToUsers').mockResolvedValue(true);
        const pushSpy = spyOn(database, 'sendPushToUsers').mockResolvedValue(undefined as any);

        try {
            const res = await send({ toUserId: RECIPIENT_ID, image: png(), caption: '  look  ' });
            expect(res.status).toBe(200);
            const body = await res.json();

            expect(body.is_from_me).toBe(true);
            expect(body.content).toBe('look');
            expect(body.image_url).toMatch(/^https:\/\/cdn\.test\/storage\/chat\/[0-9a-f-]{36}\.png$/);

            const files = storedFiles();
            expect(files).toHaveLength(1);
            expect(body.image_url.endsWith(files[0])).toBe(true);
            expect(files[0]).not.toContain('photo');

            expect(relaySpy).toHaveBeenCalledTimes(1);
            const [topics, event, payload] = relaySpy.mock.calls[0] as [string[], string, any];
            expect(topics).toEqual([RECIPIENT_ID]);
            expect(event).toBe('chat:message-received');
            expect(payload.image_url).toBe(body.image_url);
            expect(payload.is_from_me).toBe(false);
        } finally {
            saveSpy.mockRestore();
            relaySpy.mockRestore();
            pushSpy.mockRestore();
        }
    });

    test('deletes the stored image when the message cannot be saved', async () => {
        const before = storedFiles().length;
        const saveSpy = spyOn(ChatService, 'sendImageMessage').mockRejectedValue(new Error('db down'));
        try {
            const res = await send({ toUserId: RECIPIENT_ID, image: png() });
            expect(res.status).toBe(400);
            await Bun.sleep(20);
            expect(storedFiles().length).toBe(before);
        } finally {
            saveSpy.mockRestore();
        }
    });
});
