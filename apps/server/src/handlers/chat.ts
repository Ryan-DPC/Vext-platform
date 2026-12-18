import { WebSocketService } from '../services/websocket.service';
import ChatModel from '../models/chat.model.ts';
import { sendPushToUsers } from '@vext/database';
import { isValidPayload, sendInvalidPayload, WsSchemas } from '../utils/wsValidation';

export const handleChatMessage = async (ws: any, type: string, payload: any) => {
    switch (type) {
        case 'chat:send-message':
        case 'chat:send': {
            // Recipient must be an ObjectId and content a non-blank string of bounded length.
            if (!isValidPayload(WsSchemas.chatSend, payload) || !payload.content.trim()) {
                ws.send(JSON.stringify({ type: 'error', data: { message: 'Message invalide' } }));
                break;
            }
            const { toUserId, content } = payload;
            const fromUserId = ws.data.userId;
            const username = ws.data.username;

            console.log(`[chat.handler] Message from ${fromUserId} to ${toUserId} (${content.length} chars)`);

            try {
                // Save to DB
                const newMessage = await ChatModel.create({
                    from_user: fromUserId,
                    to_user: toUserId,
                    content: content,
                    read_at: null
                });

                // Prepare message object
                const messageForRecipient = {
                    id: newMessage._id,
                    content: newMessage.content,
                    from_user_id: newMessage.from_user,
                    to_user_id: newMessage.to_user,
                    created_at: newMessage.created_at || new Date(),
                    from_username: username,
                    is_from_me: false
                };

                // Emit to recipient
                WebSocketService.publish(`user:${toUserId}`, 'chat:message-received', messageForRecipient);
                void sendPushToUsers([toUserId], {
                    kind: 'chat',
                    fromUserId: String(fromUserId),
                    fromUsername: String(username || ''),
                    content
                });

            } catch (error) {
                console.error('[chat.handler] Error saving message:', error);
                ws.send(JSON.stringify({ type: 'error', data: { message: 'Failed to send message' } }));
            }
            break;
        }

        case 'chat:broadcast':
        case 'chat:global': {
            // Un message à tous les utilisateurs connectés : réservé aux admins (sinon spam global)
            if (!ws.data.isAdmin) {
                ws.send(JSON.stringify({ type: 'error', data: { message: 'Action réservée aux administrateurs' } }));
                break;
            }
            if (!isValidPayload(WsSchemas.globalChat, payload)) {
                sendInvalidPayload(ws, type);
                break;
            }
            const fromUser = ws.data.userId;
            const sender = ws.data.username;
            const globalContent = typeof payload === 'string' ? payload : payload.content;

            console.log(`[chat.handler] Global message from ${sender}:`, globalContent);

            try {
                // Broadcast to all connected users via 'global' topic
                const broadcastMessage = {
                    from_user_id: fromUser,
                    from_username: sender,
                    content: globalContent,
                    created_at: new Date(),
                    type: 'global'
                };

                WebSocketService.publish('global', 'chat:global-message', broadcastMessage);

            } catch (error) {
                console.error('[chat.handler] Error broadcasting message:', error);
                ws.send(JSON.stringify({ type: 'error', data: { message: 'Failed to broadcast message' } }));
            }
            break;
        }

        case 'chat:typing':
        case 'chat:stop-typing': {
            if (!isValidPayload(WsSchemas.chatTyping, payload)) {
                sendInvalidPayload(ws, type);
                break;
            }
            const toUserId = payload.toUserId;
            const fromUserId = String(ws.data.userId || '');
            if (!fromUserId || toUserId === fromUserId) {
                break;
            }
            WebSocketService.publish(`user:${toUserId}`, type, {
                fromUserId,
                fromUsername: ws.data.username
            });
            break;
        }
    }
};
