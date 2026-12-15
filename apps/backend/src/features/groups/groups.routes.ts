import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { JWT_SECRET } from '../../config/jwt';
import { GroupsService } from './groups.service';
import { relayToUsers } from '../../services/wsRelay';
import { sendPushToUsers } from '@vext/database';

export const groupsRoutes = new Elysia({ prefix: '/api/groups' })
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
    .guard({
        beforeHandle: ({ user, set }: any) => {
            if (!user) {
                set.status = 401;
                return { message: 'Unauthorized' };
            }
        }
    }, (app) => app
        // Create group
        .post('/create', async ({ body, user, set }) => {
            const { name, description, iconUrl } = body;
            try {
                const group = await GroupsService.createGroup((user as any).id, name, description, iconUrl);
                return {
                    success: true,
                    group: {
                        id: group._id.toString(),
                        name: group.name,
                        description: group.description,
                        owner_id: group.owner_id.toString(),
                        members: group.members.map(m => m.toString()),
                        icon_url: group.icon_url
                    }
                };
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: t.Object({
                name: t.String({ minLength: 1 }),
                description: t.Optional(t.String()),
                iconUrl: t.Optional(t.String())
            })
        })

        // Get my groups
        .get('/my-groups', async ({ user }) => {
            return await GroupsService.getMyGroups((user as any).id);
        })

        // Get group details
        .get('/:groupId', async ({ params: { groupId }, user, set }) => {
            try {
                return await GroupsService.getGroup(groupId, (user as any).id);
            } catch (err: any) {
                set.status = 404;
                return { message: err.message };
            }
        })

        // Invite member
        .post('/:groupId/invite', async ({ params: { groupId }, body, user, set }) => {
            const { friendId } = body;
            try {
                const group = await GroupsService.inviteMember(groupId, (user as any).id, friendId);
                return { success: true, message: 'Member invited successfully', group };
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: t.Object({ friendId: t.String({ minLength: 1 }) })
        })

        // Leave group
        .post('/:groupId/leave', async ({ params: { groupId }, user, set }) => {
            try {
                await GroupsService.leaveGroup(groupId, (user as any).id);
                return { success: true, message: 'Left group successfully' };
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        })

        // Delete group
        .delete('/:groupId', async ({ params: { groupId }, user, set }) => {
            try {
                await GroupsService.deleteGroup(groupId, (user as any).id);
                return { success: true, message: 'Group deleted successfully' };
            } catch (err: any) {
                set.status = 403;
                return { message: err.message };
            }
        })

        // Send a message over HTTP (fallback when the WebSocket is unavailable)
        .post('/:groupId/messages', async ({ params: { groupId }, body, user, set }) => {
            const userId = String((user as any).id);
            const username = String((user as any).username || '');
            const content = body.content.trim();
            if (!content) {
                set.status = 400;
                return { message: 'Message vide.' };
            }
            try {
                const message: any = await GroupsService.sendMessage(groupId, userId, content);
                const group: any = await GroupsService.getGroup(groupId, userId).catch(() => null);
                const memberIds: string[] = (group?.members || [])
                    .map((m: any) => String(m?.id || m?._id || m))
                    .filter(Boolean);
                const payload = {
                    id: String(message._id),
                    group_id: groupId,
                    user: { id: userId, username },
                    content: message.content,
                    created_at: message.created_at
                };
                // Members get the same live event as for a WebSocket message (sender included, to confirm it).
                void relayToUsers(memberIds.length ? memberIds : [userId], 'group:message-received', payload);
                void sendPushToUsers(memberIds.filter((id) => id !== userId), {
                    kind: 'group',
                    groupId,
                    groupName: String(group?.name || ''),
                    fromUsername: username,
                    content: message.content
                });
                return payload;
            } catch (err: any) {
                set.status = 403;
                return { message: err.message };
            }
        }, {
            body: t.Object({ content: t.String({ minLength: 1, maxLength: 2000 }) })
        })

        // Get messages
        .get('/:groupId/messages', async ({ params: { groupId }, query, user, set }) => {
            const limit = query.limit ? parseInt(query.limit as string) : 50;
            try {
                return await GroupsService.getMessages(groupId, (user as any).id, limit);
            } catch (err: any) {
                set.status = 403;
                return { message: err.message };
            }
        })
    );
