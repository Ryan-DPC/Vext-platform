
import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { JWT_SECRET } from '../../config/jwt';
import { ChatService, CHAT_CAPTION_MAX_LENGTH, MAX_VOICE_DURATION_MS, messagePreview, SavedMediaMessage } from './chat.service';
import { relayToUsers } from '../../services/wsRelay';
import { sendPushToUsers } from '@vext/database';
import { BoundedString, LIMITS, OBJECT_ID_PATTERN, ObjectIdString } from '../../utils/validation';
import { deleteStoredMediaFile, detectImageExt, storeMediaFile } from '../../utils/media';
import { detectAudioExt } from '../../utils/audio';
import { allowShared } from '../../utils/rateLimit';
import { logger } from '../../utils/logger';
import { STICKER_IDS } from './chat.stickers';

export const MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_CHAT_AUDIO_BYTES = 3 * 1024 * 1024;
const CHAT_IMAGE_FOLDER = 'chat';
const CHAT_AUDIO_FOLDER = 'chat-audio';
const MEDIA_RATE_WINDOW_MS = 10 * 60 * 1000;
const IMAGE_RATE_MAX = 20;
const VOICE_RATE_MAX = 30;
const STICKER_RATE_MAX = 60;
const OBJECT_ID_RE = new RegExp(OBJECT_ID_PATTERN);

type RouteSet = { status?: number | string };
type Failure = { error: { status: number; message: string } };
const fail = (status: number, message: string): Failure => ({ error: { status, message } });

function senderOf(user: any) {
    return { id: String(user.id), username: String(user.username || '') };
}

function isValidRecipient(toUserId: unknown, fromUserId: string): toUserId is string {
    return typeof toUserId === 'string' && OBJECT_ID_RE.test(toUserId) && toUserId !== fromUserId;
}

/** Reads a multipart body after the content type and the sender's rate limit are checked. */
async function readMultipart(request: Request, rateKey: string, rateMax: number): Promise<FormDataLike | Failure> {
    if (!(request.headers.get('content-type') || '').includes('multipart/form-data')) {
        return fail(415, 'multipart/form-data attendu.');
    }
    if (!(await allowShared(rateKey, rateMax, MEDIA_RATE_WINDOW_MS))) {
        return fail(429, 'Trop de messages envoyés, réessayez dans quelques minutes.');
    }
    try {
        return await request.formData();
    } catch {
        return fail(400, 'Formulaire invalide.');
    }
}
type FormDataLike = Awaited<ReturnType<Request['formData']>>;

/** Validates, stores and saves a media message; the stored file is removed if saving fails. */
async function storeAndSave(
    folder: string,
    bytes: Uint8Array,
    ext: string,
    save: (url: string) => Promise<SavedMediaMessage>
): Promise<SavedMediaMessage | Failure> {
    let url: string;
    try {
        url = await storeMediaFile(folder, bytes, ext);
    } catch (err: any) {
        logger.error(`[chat] media storage failed: ${err?.message || err}`);
        return fail(500, "Impossible d'enregistrer le fichier.");
    }
    try {
        return await save(url);
    } catch (err: any) {
        deleteStoredMediaFile(folder, url);
        return fail(400, err.message);
    }
}

/** Sends a saved message live to the recipient, notifies them, and returns the sender's copy. */
function deliver(from: { id: string; username: string }, toUserId: string, sent: SavedMediaMessage) {
    const { created_at, ...fields } = sent;
    const message = {
        ...fields,
        from_user_id: from.id,
        to_user_id: toUserId,
        created_at: (created_at ? new Date(created_at) : new Date()).toISOString(),
        from_username: from.username
    };
    void relayToUsers([toUserId], 'chat:message-received', { ...message, is_from_me: false });
    void sendPushToUsers([toUserId], {
        kind: 'chat',
        fromUserId: from.id,
        fromUsername: from.username,
        content: messagePreview(sent)
    });
    return { ...message, is_from_me: true };
}

function respond<T>(set: RouteSet, result: T | Failure) {
    if (result && typeof result === 'object' && 'error' in (result as any)) {
        const { status, message } = (result as Failure).error;
        set.status = status;
        return { message };
    }
    return result as T;
}

export const chatRoutes = new Elysia({ prefix: '/api/chat' })
    .use(jwt({
        name: 'jwt',
        secret: JWT_SECRET
    }))
    .derive(async ({ headers, jwt }) => {
        const auth = headers['authorization'];
        if (!auth || !auth.startsWith('Bearer ')) {
            return { user: null };
        }
        const token = auth.slice(7);
        const payload = await jwt.verify(token);
        return { user: payload };
    })
    .onBeforeHandle(({ user, set }) => {
        if (!user) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
    })
    .post('/send', async ({ body, user, set }) => {
        const { toUserId, content } = body;
        try {
            const fromUserId = String((user as any).id);
            const fromUsername = String((user as any).username || '');
            const sent = await ChatService.sendMessage(fromUserId, toUserId, content);
            // Same live event and push as a message sent through the WebSocket server.
            void relayToUsers([String(toUserId)], 'chat:message-received', {
                id: sent.id,
                content: sent.content,
                from_user_id: fromUserId,
                to_user_id: String(toUserId),
                created_at: new Date().toISOString(),
                from_username: fromUsername,
                is_from_me: false
            });
            void sendPushToUsers([String(toUserId)], { kind: 'chat', fromUserId, fromUsername, content: sent.content });
            return sent;
        } catch (err: any) {
            set.status = 400;
            return { message: err.message };
        }
    }, {
        body: t.Object({
            toUserId: ObjectIdString(),
            content: BoundedString(LIMITS.chatContent)
        })
    })
    /**
     * Sends an image (multipart: `toUserId`, `image`, optional `caption`).
     * Upload, validation, storage and message creation happen in one request,
     * so a message can never point to a file the server did not validate.
     */
    .post('/send-image', async ({ request, user, set }) => {
        const from = senderOf(user);
        const form = await readMultipart(request, `chat-image:${from.id}`, IMAGE_RATE_MAX);
        if ('error' in form) return respond(set, form);

        const toUserId = form.get('toUserId');
        const caption = form.get('caption') ?? '';
        const file = form.get('image');

        if (!isValidRecipient(toUserId, from.id)) return respond(set, fail(400, 'Destinataire invalide.'));
        if (typeof caption !== 'string' || caption.length > CHAT_CAPTION_MAX_LENGTH) {
            return respond(set, fail(400, `Légende invalide (${CHAT_CAPTION_MAX_LENGTH} caractères maximum).`));
        }
        if (!(file instanceof File)) return respond(set, fail(400, 'Image manquante.'));
        if (file.size > MAX_CHAT_IMAGE_BYTES) return respond(set, fail(413, 'Image trop lourde (5 Mo maximum).'));

        const bytes = new Uint8Array(await file.arrayBuffer());
        const ext = detectImageExt(bytes);
        if (!ext) return respond(set, fail(400, 'Format non supporté (PNG, JPEG, GIF ou WebP).'));

        const sent = await storeAndSave(CHAT_IMAGE_FOLDER, bytes, ext, (url) =>
            ChatService.sendImageMessage(from.id, toUserId, url, caption)
        );
        if ('error' in sent) return respond(set, sent);
        return deliver(from, toUserId, sent);
    })
    /** Sends a voice note (multipart: `toUserId`, `audio`, `durationMs`). */
    .post('/send-voice', async ({ request, user, set }) => {
        const from = senderOf(user);
        const form = await readMultipart(request, `chat-voice:${from.id}`, VOICE_RATE_MAX);
        if ('error' in form) return respond(set, form);

        const toUserId = form.get('toUserId');
        const durationRaw = form.get('durationMs');
        const file = form.get('audio');
        const durationMs = typeof durationRaw === 'string' && /^\d{1,7}$/.test(durationRaw) ? Number(durationRaw) : NaN;

        if (!isValidRecipient(toUserId, from.id)) return respond(set, fail(400, 'Destinataire invalide.'));
        if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > MAX_VOICE_DURATION_MS) {
            return respond(set, fail(400, 'Durée invalide (2 minutes maximum).'));
        }
        if (!(file instanceof File)) return respond(set, fail(400, 'Audio manquant.'));
        if (file.size > MAX_CHAT_AUDIO_BYTES) return respond(set, fail(413, 'Message vocal trop lourd (3 Mo maximum).'));

        const bytes = new Uint8Array(await file.arrayBuffer());
        const ext = detectAudioExt(bytes);
        if (!ext) return respond(set, fail(400, 'Format audio non supporté.'));

        const sent = await storeAndSave(CHAT_AUDIO_FOLDER, bytes, ext, (url) =>
            ChatService.sendVoiceMessage(from.id, toUserId, url, durationMs)
        );
        if ('error' in sent) return respond(set, sent);
        return deliver(from, toUserId, sent);
    })
    /** Sends a sticker from the built-in pack (JSON: `toUserId`, `stickerId`). */
    .post('/send-sticker', async ({ body, user, set }) => {
        const from = senderOf(user);
        if (body.toUserId === from.id) return respond(set, fail(400, 'Destinataire invalide.'));
        if (!(await allowShared(`chat-sticker:${from.id}`, STICKER_RATE_MAX, MEDIA_RATE_WINDOW_MS))) {
            return respond(set, fail(429, 'Trop de messages envoyés, réessayez dans quelques minutes.'));
        }
        try {
            const sent = await ChatService.sendStickerMessage(from.id, body.toUserId, body.stickerId);
            return deliver(from, body.toUserId, sent);
        } catch (err: any) {
            return respond(set, fail(400, err.message));
        }
    }, {
        body: t.Object({
            toUserId: ObjectIdString(),
            stickerId: t.Union(STICKER_IDS.map((id) => t.Literal(id)))
        })
    })
    .get('/inbox', async ({ user }) => {
        return await ChatService.getInbox((user as any).id);
    })
    .get('/conversation/:otherUserId', async ({ params: { otherUserId }, user }) => {
        return await ChatService.getConversation((user as any).id, otherUserId);
    }, {
        params: t.Object({ otherUserId: ObjectIdString() })
    })
    .post('/mark-read/:messageId', async ({ params: { messageId }, user, set }) => {
        try {
            await ChatService.markAsRead(messageId, (user as any).id);
            return { success: true };
        } catch (err: any) {
            set.status = 400;
            return { message: err.message };
        }
    }, {
        params: t.Object({ messageId: ObjectIdString() })
    })
    .get('/unread-count', async ({ user }) => {
        return { count: await ChatService.getUnreadCount((user as any).id) };
    })
    .get('/conversations', async ({ user }) => {
        return await ChatService.getConversationsList((user as any).id);
    });
