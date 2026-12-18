import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { createHmac } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as database from '@vext/database';

const SECRET = 'test-secret-'.padEnd(40, 'x');
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(payload: unknown) {
    const h = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ typ: 'access', exp: Math.floor(Date.now() / 1000) + 3600, ...(payload as object) })}`;
    return `${h}.${createHmac('sha256', SECRET).update(h).digest('base64url')}`;
}

const SENDER_ID = '0000000000000000000000a1';
const MEMBER_ID = '0000000000000000000000b2';
const GROUP_ID = '0000000000000000000000e1';
const OTHER_GROUP_ID = '0000000000000000000000e2';
const sender = token({ id: SENDER_ID, username: 'sender#0001', isAdmin: false });

const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00];
const png = (size = PNG_HEADER.length) => {
    const bytes = new Uint8Array(size);
    bytes.set(PNG_HEADER);
    return new File([bytes], 'photo.png', { type: 'image/png' });
};

const WEBM_HEADER = [0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01];
const M4A_HEADER = [0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20, 0x00, 0x00];
const audioFile = (header: number[], size = header.length) => {
    const bytes = new Uint8Array(size);
    bytes.set(header);
    return new File([bytes], 'voice', { type: 'audio/webm' });
};

const GROUP_DTO = {
    id: GROUP_ID,
    name: 'Alpha Squad',
    owner_id: SENDER_ID,
    members: [
        { id: SENDER_ID, username: 'sender#0001', profile_pic: '/public/avatars/a.png', status: 'online', current_game: null, is_online: true },
        { id: MEMBER_ID, username: 'mate#0002', profile_pic: '/public/avatars/b.png', status: 'online', current_game: null, is_online: true }
    ]
};

let app: any;
let wsRelay: typeof import('../../services/wsRelay');
let GroupsService: typeof import('./groups.service').GroupsService;
let storageDir: string;

beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vext-group-media-'));
    process.env.STORAGE_PATH = storageDir;
    process.env.STORAGE_PUBLIC_URL = 'https://cdn.test/storage';
    wsRelay = await import('../../services/wsRelay');
    GroupsService = (await import('./groups.service')).GroupsService;
    app = (await import('./groups.routes')).groupsRoutes;
});

afterAll(() => {
    fs.rmSync(storageDir, { recursive: true, force: true });
});

const storedFiles = (folder: string) => {
    const dir = path.join(storageDir, folder);
    return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
};

const sendImage = (fields: Record<string, string | File>, groupId = GROUP_ID, tok: string | null = sender) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    const headers: Record<string, string> = {};
    if (tok) headers.Authorization = `Bearer ${tok}`;
    return app.handle(new Request(`http://localhost/api/groups/${groupId}/messages/image`, { method: 'POST', headers, body: form }));
};

const sendVoice = (fields: Record<string, string | File>, groupId = GROUP_ID, tok: string | null = sender) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    const headers: Record<string, string> = {};
    if (tok) headers.Authorization = `Bearer ${tok}`;
    return app.handle(new Request(`http://localhost/api/groups/${groupId}/messages/voice`, { method: 'POST', headers, body: form }));
};

const sendSticker = (body: unknown, groupId = GROUP_ID, tok: string | null = sender) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (tok) headers.Authorization = `Bearer ${tok}`;
    return app.handle(new Request(`http://localhost/api/groups/${groupId}/messages/sticker`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body)
    }));
};

describe('group chat media', () => {
    const spies: Array<{ mockRestore: () => void }> = [];
    const track = <T extends { mockRestore: () => void }>(spy: T): T => {
        spies.push(spy);
        return spy;
    };

    afterEach(() => {
        for (const s of spies.splice(0)) {
            s.mockRestore();
        }
    });

    describe('images', () => {
        test('without token => 401', async () => {
            expect((await sendImage({ image: png() }, GROUP_ID, null)).status).toBe(401);
        });

        test('rejects invalid groupId, fake PNG, oversized image, and too long caption', async () => {
            expect((await sendImage({ image: png() }, 'not-an-id')).status).toBe(400);
            expect((await sendImage({ image: new File(['<svg/>'], 'evil.png', { type: 'image/png' }) })).status).toBe(400);
            expect((await sendImage({ image: png(5 * 1024 * 1024 + 1) })).status).toBe(413);
            expect((await sendImage({ image: png(), caption: 'x'.repeat(1001) })).status).toBe(400);
            expect(storedFiles('chat')).toHaveLength(0);
        });

        test('rejects non-member (403) before writing any file to disk', async () => {
            track(spyOn(GroupsService, 'getGroup').mockImplementation(async () => {
                throw new Error('You are not a member of this group');
            }));

            const res = await sendImage({ image: png() }, OTHER_GROUP_ID);
            expect(res.status).toBe(403);
            expect(storedFiles('chat')).toHaveLength(0);
        });

        test('stores image, broadcasts to all members and pushes to other members', async () => {
            track(spyOn(GroupsService, 'getGroup').mockResolvedValue(GROUP_DTO));
            track(spyOn(GroupsService, 'sendImageMessage').mockImplementation(
                async (_g: string, _u: string, imageUrl: string, caption = '') => ({
                    _id: 'msg-img-1',
                    content: caption.trim(),
                    image_url: imageUrl,
                    audio_url: null,
                    audio_duration_ms: null,
                    sticker_id: null,
                    created_at: new Date('2026-12-16T10:00:00Z')
                }) as any
            ));
            const relaySpy = track(spyOn(wsRelay, 'relayToUsers').mockResolvedValue(true));
            const pushSpy = track(spyOn(database, 'sendPushToUsers').mockResolvedValue(undefined as any));

            const res = await sendImage({ image: png(), caption: '  GG squad  ' });
            expect(res.status).toBe(200);
            const body = await res.json();

            expect(body.group_id).toBe(GROUP_ID);
            expect(body.content).toBe('GG squad');
            expect(body.image_url).toMatch(/^https:\/\/cdn\.test\/storage\/chat\/[0-9a-f-]{36}\.png$/);
            expect(storedFiles('chat')).toHaveLength(1);

            expect(relaySpy).toHaveBeenCalledTimes(1);
            const [relayIds, event, payload] = relaySpy.mock.calls[0] as [string[], string, any];
            expect(relayIds).toEqual([SENDER_ID, MEMBER_ID]);
            expect(event).toBe('group:message-received');
            expect(payload.image_url).toBe(body.image_url);

            expect(pushSpy).toHaveBeenCalledWith([MEMBER_ID], expect.objectContaining({
                kind: 'group',
                groupId: GROUP_ID,
                content: 'GG squad'
            }));
        });

        test('deletes stored image if saving the message fails', async () => {
            const before = storedFiles('chat').length;
            track(spyOn(GroupsService, 'getGroup').mockResolvedValue(GROUP_DTO));
            track(spyOn(GroupsService, 'sendImageMessage').mockImplementation(async () => {
                throw new Error('db down');
            }));

            const res = await sendImage({ image: png() });
            expect(res.status).toBe(400);
            await Bun.sleep(20);
            expect(storedFiles('chat').length).toBe(before);
        });
    });

    describe('voice messages', () => {
        test('without token => 401', async () => {
            expect((await sendVoice({ durationMs: '3000', audio: audioFile(WEBM_HEADER) }, GROUP_ID, null)).status).toBe(401);
        });

        test('rejects invalid audio, oversized note, invalid duration, and non-member before storage', async () => {
            expect((await sendVoice({ durationMs: '2000', audio: new File(['not-audio'], 'v.webm') })).status).toBe(400);
            expect((await sendVoice({ durationMs: '2000', audio: audioFile(WEBM_HEADER, 3 * 1024 * 1024 + 1) })).status).toBe(413);
            expect((await sendVoice({ durationMs: '0', audio: audioFile(WEBM_HEADER) })).status).toBe(400);
            expect((await sendVoice({ durationMs: '120001', audio: audioFile(WEBM_HEADER) })).status).toBe(400);

            track(spyOn(GroupsService, 'getGroup').mockImplementation(async () => {
                throw new Error('You are not a member of this group');
            }));
            expect((await sendVoice({ durationMs: '3000', audio: audioFile(WEBM_HEADER) }, OTHER_GROUP_ID)).status).toBe(403);
            expect(storedFiles('chat-audio')).toHaveLength(0);
        });

        test('stores WebM and M4A voice notes, broadcasts live and sends push preview', async () => {
            track(spyOn(GroupsService, 'getGroup').mockResolvedValue(GROUP_DTO));
            track(spyOn(GroupsService, 'sendVoiceMessage').mockImplementation(
                async (_g: string, _u: string, audioUrl: string, durationMs: number) => ({
                    _id: `msg-voice-${durationMs}`,
                    content: '',
                    image_url: null,
                    audio_url: audioUrl,
                    audio_duration_ms: durationMs,
                    sticker_id: null,
                    created_at: new Date('2026-12-16T10:01:00Z')
                }) as any
            ));
            const relaySpy = track(spyOn(wsRelay, 'relayToUsers').mockResolvedValue(true));
            const pushSpy = track(spyOn(database, 'sendPushToUsers').mockResolvedValue(undefined as any));

            const webmRes = await sendVoice({ durationMs: '4200', audio: audioFile(WEBM_HEADER) });
            expect(webmRes.status).toBe(200);
            const webmBody = await webmRes.json();
            expect(webmBody.audio_url).toMatch(/\.webm$/);
            expect(webmBody.audio_duration_ms).toBe(4200);

            const m4aRes = await sendVoice({ durationMs: '7500', audio: audioFile(M4A_HEADER) });
            expect(m4aRes.status).toBe(200);
            const m4aBody = await m4aRes.json();
            expect(m4aBody.audio_url).toMatch(/\.m4a$/);
            expect(storedFiles('chat-audio')).toHaveLength(2);

            expect(relaySpy).toHaveBeenCalledTimes(2);
            expect(pushSpy).toHaveBeenLastCalledWith([MEMBER_ID], expect.objectContaining({
                kind: 'group',
                groupId: GROUP_ID,
                content: '🎤 Message vocal'
            }));
        });
    });

    describe('stickers', () => {
        test('without token => 401 and unknown sticker => 422', async () => {
            expect((await sendSticker({ stickerId: 'gg' }, GROUP_ID, null)).status).toBe(401);
            expect((await sendSticker({ stickerId: '../evil' })).status).toBe(422);
        });

        test('rejects non-member with 403', async () => {
            track(spyOn(GroupsService, 'getGroup').mockImplementation(async () => {
                throw new Error('You are not a member of this group');
            }));
            expect((await sendSticker({ stickerId: 'gg' }, OTHER_GROUP_ID)).status).toBe(403);
        });

        test('saves known sticker, relays live and pushes sticker preview', async () => {
            track(spyOn(GroupsService, 'getGroup').mockResolvedValue(GROUP_DTO));
            track(spyOn(GroupsService, 'sendStickerMessage').mockResolvedValue({
                _id: 'msg-stk-1',
                content: '',
                image_url: null,
                audio_url: null,
                audio_duration_ms: null,
                sticker_id: 'gg',
                created_at: new Date('2026-12-16T10:02:00Z')
            } as any));
            const relaySpy = track(spyOn(wsRelay, 'relayToUsers').mockResolvedValue(true));
            const pushSpy = track(spyOn(database, 'sendPushToUsers').mockResolvedValue(undefined as any));

            const res = await sendSticker({ stickerId: 'gg' });
            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.sticker_id).toBe('gg');
            expect(relaySpy).toHaveBeenCalledWith([SENDER_ID, MEMBER_ID], 'group:message-received', expect.objectContaining({
                group_id: GROUP_ID,
                sticker_id: 'gg'
            }));
            expect(pushSpy).toHaveBeenCalledWith([MEMBER_ID], expect.objectContaining({
                kind: 'group',
                groupId: GROUP_ID,
                content: '✨ Sticker'
            }));
        });
    });
});
