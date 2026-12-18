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
    const h = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ typ: 'access', exp: Math.floor(Date.now() / 1000) + 3600, ...(payload as object) })}`;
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

const storedFiles = (folder = 'chat') => {
    const dir = path.join(storageDir, folder);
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
                audio_url: null,
                audio_duration_ms: null,
                sticker_id: null,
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

const WEBM_HEADER = [0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01];
const M4A_HEADER = [0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20, 0x00, 0x00];
const audioFile = (header: number[], size = header.length) => {
    const bytes = new Uint8Array(size);
    bytes.set(header);
    return new File([bytes], 'voice', { type: 'audio/webm' });
};

const sendVoice = (fields: Record<string, string | File>, tok: string | null = sender) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    const headers: Record<string, string> = {};
    if (tok) headers.Authorization = `Bearer ${tok}`;
    return app.handle(new Request('http://localhost/api/chat/send-voice', { method: 'POST', headers, body: form }));
};

const sendSticker = (body: unknown, tok: string | null = sender) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (tok) headers.Authorization = `Bearer ${tok}`;
    return app.handle(new Request('http://localhost/api/chat/send-sticker', { method: 'POST', headers, body: JSON.stringify(body) }));
};

const savedMedia = (fields: Record<string, unknown>) => ({
    id: '0000000000000000000000d4',
    content: '',
    image_url: null,
    audio_url: null,
    audio_duration_ms: null,
    sticker_id: null,
    created_at: new Date(),
    ...fields
});

describe('voice messages', () => {
    test('without token => 401', async () => {
        expect((await sendVoice({ toUserId: RECIPIENT_ID, durationMs: '1000', audio: audioFile(WEBM_HEADER) }, null)).status).toBe(401);
    });

    test('a non-audio file is rejected before storage', async () => {
        const res = await sendVoice({ toUserId: RECIPIENT_ID, durationMs: '1000', audio: png() });
        expect(res.status).toBe(400);
        expect(storedFiles('chat-audio')).toHaveLength(0);
    });

    test('an oversized voice note is rejected', async () => {
        const res = await sendVoice({ toUserId: RECIPIENT_ID, durationMs: '1000', audio: audioFile(WEBM_HEADER, 3 * 1024 * 1024 + 1) });
        expect(res.status).toBe(413);
    });

    test('an invalid or too long duration is rejected', async () => {
        for (const durationMs of ['0', '-5', 'abc', '120001', '1e5']) {
            expect((await sendVoice({ toUserId: RECIPIENT_ID, durationMs, audio: audioFile(WEBM_HEADER) })).status).toBe(400);
        }
    });

    test('stores WebM and M4A recordings and relays them live', async () => {
        const saveSpy = spyOn(ChatService, 'sendVoiceMessage').mockImplementation(
            async (_from: string, _to: string, audioUrl: string, durationMs: number) =>
                savedMedia({ audio_url: audioUrl, audio_duration_ms: durationMs })
        );
        const relaySpy = spyOn(wsRelay, 'relayToUsers').mockResolvedValue(true);
        const pushSpy = spyOn(database, 'sendPushToUsers').mockResolvedValue(undefined as any);
        try {
            for (const [header, ext] of [[WEBM_HEADER, 'webm'], [M4A_HEADER, 'm4a']] as const) {
                const res = await sendVoice({ toUserId: RECIPIENT_ID, durationMs: '4200', audio: audioFile([...header]) });
                expect(res.status).toBe(200);
                const body = await res.json();
                expect(body.audio_url).toMatch(new RegExp(`^https://cdn\\.test/storage/chat-audio/[0-9a-f-]{36}\\.${ext}$`));
                expect(body.audio_duration_ms).toBe(4200);
            }
            expect(storedFiles('chat-audio')).toHaveLength(2);
            expect(relaySpy).toHaveBeenCalledTimes(2);
            const push = pushSpy.mock.calls[0]![1] as any;
            expect(push.content).toBe('🎤 Message vocal');
        } finally {
            saveSpy.mockRestore();
            relaySpy.mockRestore();
            pushSpy.mockRestore();
        }
    });
});

describe('stickers', () => {
    test('without token => 401', async () => {
        expect((await sendSticker({ toUserId: RECIPIENT_ID, stickerId: 'gg' }, null)).status).toBe(401);
    });

    test('an unknown sticker is rejected by the schema', async () => {
        const res = await sendSticker({ toUserId: RECIPIENT_ID, stickerId: '../../etc/passwd' });
        expect(res.status).toBe(422);
    });

    test('sending a sticker to yourself is rejected', async () => {
        expect((await sendSticker({ toUserId: SENDER_ID, stickerId: 'gg' })).status).toBe(400);
    });

    test('a known sticker is saved and relayed live', async () => {
        const saveSpy = spyOn(ChatService, 'sendStickerMessage').mockImplementation(
            async (_from: string, _to: string, stickerId: string) => savedMedia({ sticker_id: stickerId })
        );
        const relaySpy = spyOn(wsRelay, 'relayToUsers').mockResolvedValue(true);
        const pushSpy = spyOn(database, 'sendPushToUsers').mockResolvedValue(undefined as any);
        try {
            const res = await sendSticker({ toUserId: RECIPIENT_ID, stickerId: 'gg' });
            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.sticker_id).toBe('gg');
            expect(body.is_from_me).toBe(true);
            const [, event, payload] = relaySpy.mock.calls[0] as [string[], string, any];
            expect(event).toBe('chat:message-received');
            expect(payload.sticker_id).toBe('gg');
            expect((pushSpy.mock.calls[0]![1] as any).content).toBe('✨ Sticker');
        } finally {
            saveSpy.mockRestore();
            relaySpy.mockRestore();
            pushSpy.mockRestore();
        }
    });
});
