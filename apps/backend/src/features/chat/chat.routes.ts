
import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { JWT_SECRET } from '../../config/jwt';
import { ChatService } from './chat.service';
import { relayToUsers } from '../../services/wsRelay';
import { sendPushToUsers } from '@vext/database';
import { BoundedString, LIMITS, ObjectIdString } from '../../utils/validation';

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
