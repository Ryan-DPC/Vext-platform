
import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { JWT_SECRET } from '../../config/jwt';
import fs from 'fs';
import path from 'path';
import { ChatService, CHAT_CAPTION_MAX_LENGTH, IMAGE_MESSAGE_PREVIEW } from './chat.service';
import { relayToUsers } from '../../services/wsRelay';
import { sendPushToUsers } from '@vext/database';
import { BoundedString, LIMITS, OBJECT_ID_PATTERN, ObjectIdString } from '../../utils/validation';
import { detectImageExt, storeImage, storagePublicBase } from '../../utils/image';
import { allow } from '../../utils/rateLimit';
import { logger } from '../../utils/logger';

export const MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024;
const CHAT_IMAGE_FOLDER = 'chat';
const CHAT_IMAGE_RATE_MAX = 20;
const CHAT_IMAGE_RATE_WINDOW_MS = 10 * 60 * 1000;
const OBJECT_ID_RE = new RegExp(OBJECT_ID_PATTERN);

/** Removes a stored chat image when the message could not be saved (no orphan files). */
function deleteStoredChatImage(publicUrl: string): void {
    const prefix = `${storagePublicBase()}/${CHAT_IMAGE_FOLDER}/`;
    if (!publicUrl.startsWith(prefix)) return;
    const name = path.basename(publicUrl.slice(prefix.length));
    const file = path.resolve(process.env.STORAGE_PATH || './storage', CHAT_IMAGE_FOLDER, name);
    fs.promises.unlink(file).catch(() => undefined);
}

export const chatRoutes = new Elysia({ prefix: '/api/chat' })
    .use(jwt({
        name: 'jwt',
        secret: JWT_SECRET
    }))
    .derive(async ({ headers, jwt, set }) => {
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
     * so a message can never point to an image the server did not validate.
     */
    .post('/send-image', async ({ request, user, set }) => {
        const fromUserId = String((user as any).id);
        const fromUsername = String((user as any).username || '');

        if (!(request.headers.get('content-type') || '').includes('multipart/form-data')) {
            set.status = 415;
            return { message: 'multipart/form-data attendu.' };
        }
        if (!allow(`chat-image:${fromUserId}`, CHAT_IMAGE_RATE_MAX, CHAT_IMAGE_RATE_WINDOW_MS)) {
            set.status = 429;
            return { message: "Trop d'images envoyées, réessayez dans quelques minutes." };
        }

        let form: Awaited<ReturnType<Request['formData']>>;
        try {
            form = await request.formData();
        } catch {
            set.status = 400;
            return { message: 'Formulaire invalide.' };
        }

        const toUserId = form.get('toUserId');
        const caption = form.get('caption') ?? '';
        const file = form.get('image');

        if (typeof toUserId !== 'string' || !OBJECT_ID_RE.test(toUserId) || toUserId === fromUserId) {
            set.status = 400;
            return { message: 'Destinataire invalide.' };
        }
        if (typeof caption !== 'string' || caption.length > CHAT_CAPTION_MAX_LENGTH) {
            set.status = 400;
            return { message: `Légende invalide (${CHAT_CAPTION_MAX_LENGTH} caractères maximum).` };
        }
        if (!(file instanceof File)) {
            set.status = 400;
            return { message: 'Image manquante.' };
        }
        if (file.size > MAX_CHAT_IMAGE_BYTES) {
            set.status = 413;
            return { message: 'Image trop lourde (5 Mo maximum).' };
        }

        const bytes = new Uint8Array(await file.arrayBuffer());
        const ext = detectImageExt(bytes);
        if (!ext) {
            set.status = 400;
            return { message: 'Format non supporté (PNG, JPEG, GIF ou WebP).' };
        }

        let imageUrl: string;
        try {
            imageUrl = await storeImage(CHAT_IMAGE_FOLDER, bytes, ext);
        } catch (err: any) {
            logger.error(`[chat] image storage failed: ${err?.message || err}`);
            set.status = 500;
            return { message: "Impossible d'enregistrer l'image." };
        }

        let sent: Awaited<ReturnType<typeof ChatService.sendImageMessage>>;
        try {
            sent = await ChatService.sendImageMessage(fromUserId, toUserId, imageUrl, caption);
        } catch (err: any) {
            deleteStoredChatImage(imageUrl);
            set.status = 400;
            return { message: err.message };
        }

        const createdAt = (sent.created_at ? new Date(sent.created_at) : new Date()).toISOString();
        void relayToUsers([toUserId], 'chat:message-received', {
            id: sent.id,
            content: sent.content,
            image_url: sent.image_url,
            from_user_id: fromUserId,
            to_user_id: toUserId,
            created_at: createdAt,
            from_username: fromUsername,
            is_from_me: false
        });
        void sendPushToUsers([toUserId], {
            kind: 'chat',
            fromUserId,
            fromUsername,
            content: sent.content || IMAGE_MESSAGE_PREVIEW
        });

        return {
            id: sent.id,
            content: sent.content,
            image_url: sent.image_url,
            from_user_id: fromUserId,
            to_user_id: toUserId,
            created_at: createdAt,
            is_from_me: true
        };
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
