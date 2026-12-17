import { WebSocketService } from '../services/websocket.service';
import { GroupsService } from '../services/groups.service';
import GroupModel from '../models/group.model';
import { sendPushToUsers } from '@vext/database';
import { isValidPayload, sendInvalidPayload, WsSchemas } from '../utils/wsValidation';

export const handleGroupMessage = async (ws: any, type: string, payload: any) => {
    const userId = ws.data.userId;
    const username = ws.data.username;

    switch (type) {
        case 'group:join': {
            if (!isValidPayload(WsSchemas.groupIdOnly, payload)) {
                sendInvalidPayload(ws, type);
                break;
            }
            const { groupId } = payload;
            console.log(`[group.handler] User ${username} joining group ${groupId}`);

            try {
                // Verify user is a member
                const group = await GroupsService.getGroup(groupId, userId);

                if (!ws.data.joinedGroups) {
                    ws.data.joinedGroups = new Set<string>();
                }
                ws.data.joinedGroups.add(groupId);

                // Subscribe to group topic
                ws.subscribe(`group:${groupId}`);

                // Notify user of successful join
                ws.send(JSON.stringify({
                    type: 'group:joined',
                    data: { groupId, group }
                }));

                // Notify other members
                WebSocketService.publish(`group:${groupId}`, 'group:member-online', {
                    userId,
                    username
                });
            } catch (error: any) {
                console.error('[group.handler] Join error:', error);
                ws.send(JSON.stringify({
                    type: 'error',
                    data: { message: error.message }
                }));
            }
            break;
        }

        case 'group:send-message': {
            if (!isValidPayload(WsSchemas.groupSendMessage, payload) || !payload.content.trim()) {
                sendInvalidPayload(ws, type);
                return;
            }
            const { groupId: msgGroupId, content } = payload;

            console.log(`[group.handler] Message from ${username} in group ${msgGroupId}:`, content);

            try {
                // Save message to DB
                const message = await GroupsService.sendMessage(msgGroupId, userId, content);

                // Populate user info for broadcast
                const user = await import('../models/user.model').then(m => m.default);
                const userDoc = await user.findById(userId).select('username profile_pic').lean();

                // Broadcast to all group members
                const messagePayload = {
                    id: message._id.toString(),
                    group_id: msgGroupId,
                    user: {
                        id: userId,
                        username: (userDoc as any)?.username || username,
                        profile_pic: (userDoc as any)?.profile_pic
                    },
                    content: message.content,
                    image_url: null,
                    audio_url: null,
                    audio_duration_ms: null,
                    sticker_id: null,
                    created_at: message.created_at
                };

                WebSocketService.publish(`group:${msgGroupId}`, 'group:message-received', messagePayload);

                const group: any = await GroupModel.findById(msgGroupId, { name: 1, members: 1 }).lean();
                if (group) {
                    void sendPushToUsers(
                        (group.members || []).map(String).filter((id: string) => id !== String(userId)),
                        {
                            kind: 'group',
                            groupId: String(msgGroupId),
                            groupName: String(group.name || ''),
                            fromUsername: messagePayload.user.username,
                            content: String(message.content)
                        }
                    );
                }

            } catch (error: any) {
                console.error('[group.handler] Send message error:', error);
                ws.send(JSON.stringify({
                    type: 'error',
                    data: { message: error.message }
                }));
            }
            break;
        }

        case 'group:leave': {
            if (!isValidPayload(WsSchemas.groupIdOnly, payload)) {
                sendInvalidPayload(ws, type);
                break;
            }
            const { groupId: leaveGroupId } = payload;
            console.log(`[group.handler] User ${username} leaving group ${leaveGroupId}`);

            try {
                if (ws.data?.joinedGroups?.has(leaveGroupId)) {
                    ws.data.joinedGroups.delete(leaveGroupId);
                    ws.publish(`group:${leaveGroupId}`, JSON.stringify({
                        type: 'group:stop-typing',
                        data: { groupId: leaveGroupId, userId, username }
                    }));
                }

                // Unsubscribe from group topic
                ws.unsubscribe(`group:${leaveGroupId}`);

                // Notify other members
                WebSocketService.publish(`group:${leaveGroupId}`, 'group:member-offline', {
                    userId,
                    username
                });

                ws.send(JSON.stringify({
                    type: 'group:left',
                    data: { groupId: leaveGroupId }
                }));
            } catch (error: any) {
                console.error('[group.handler] Leave error:', error);
            }
            break;
        }

        case 'group:typing':
        case 'group:stop-typing': {
            if (!isValidPayload(WsSchemas.groupIdOnly, payload)) {
                sendInvalidPayload(ws, type);
                break;
            }
            const { groupId: typingGroupId } = payload;
            if (!ws.data?.joinedGroups?.has(typingGroupId)) {
                break;
            }
            ws.publish(`group:${typingGroupId}`, JSON.stringify({
                type,
                data: { groupId: typingGroupId, userId, username }
            }));
            break;
        }
    }
};

export const handleGroupDisconnect = (ws: any) => {
    const joinedGroups: Set<string> | undefined = ws?.data?.joinedGroups;
    if (!joinedGroups || joinedGroups.size === 0) return;

    const userId = ws?.data?.userId;
    const username = ws?.data?.username;
    for (const groupId of joinedGroups) {
        ws.publish(`group:${groupId}`, JSON.stringify({
            type: 'group:stop-typing',
            data: { groupId, userId, username }
        }));
    }
    joinedGroups.clear();
};
