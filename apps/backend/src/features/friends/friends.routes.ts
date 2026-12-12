
import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { JWT_SECRET } from '../../config/jwt';
import { FriendsService } from './friends.service';
import { sendPushToUsers } from '@vext/database';
import { relayToUsers } from '../../services/wsRelay';
import { notifyUser } from '../notifications/notifications.service';

export const friendsRoutes = new Elysia({ prefix: '/api/friends' })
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
    .get('/list', async ({ user }) => {
        return await FriendsService.getFriends((user as any).id);
    })
    .get('/requests', async ({ user }) => {
        return await FriendsService.getFriendRequests((user as any).id);
    })
    .post('/add', async ({ body, user, set }) => {
        const { friendId } = body;
        try {
            const result = await FriendsService.sendFriendRequest((user as any).id, friendId);
            // result === 1 means a reverse request existed and was auto-accepted.
            void sendPushToUsers([friendId], {
                kind: result === 1 ? 'friend-accepted' : 'friend-request',
                fromUsername: String((user as any).username || '')
            });
            // Live refresh of the Social screens (names used by the web and mobile clients).
            void relayToUsers(
                result === 1 ? [friendId, String((user as any).id)] : [friendId],
                result === 1 ? 'friend:request-accepted-notification' : 'friend:request-sent',
                { fromUserId: String((user as any).id), fromUsername: String((user as any).username || '') }
            );
            const senderName = String((user as any).username || '');
            if (result === 1) {
                void notifyUser(friendId, {
                    title: 'Demande d\'ami acceptée',
                    message: `${senderName} et vous êtes maintenant amis.`,
                    type: 'success',
                    actionUrl: '/social'
                });
            } else {
                void notifyUser(friendId, {
                    title: 'Nouvelle demande d\'ami',
                    message: `${senderName} vous a envoyé une demande d'ami.`,
                    type: 'invite',
                    actionUrl: '/social'
                });
            }
            return { success: true, id: result };
        } catch (err: any) {
            set.status = 400;
            return { message: err.message };
        }
    }, {
        body: t.Object({ friendId: t.String({ minLength: 1 }) })
    })
    .post('/accept', async ({ body, user, set }) => {
        const { requestId } = body;
        const accepterId = String((user as any).id);
        try {
            const requesterId = await FriendsService.getPendingRequester(requestId, accepterId);
            await FriendsService.acceptFriendRequest(requestId, accepterId);
            if (requesterId) {
                void sendPushToUsers([requesterId], {
                    kind: 'friend-accepted',
                    fromUsername: String((user as any).username || '')
                });
                void notifyUser(requesterId, {
                    title: 'Demande d\'ami acceptée',
                    message: `${String((user as any).username || '')} a accepté votre demande d'ami.`,
                    type: 'success',
                    actionUrl: '/social'
                });
                void relayToUsers([requesterId, accepterId], 'friend:request-accepted-notification', {
                    fromUserId: accepterId,
                    fromUsername: String((user as any).username || '')
                });
            }
            return { success: true };
        } catch (err: any) {
            set.status = 400;
            return { message: err.message };
        }
    }, {
        body: t.Object({ requestId: t.String({ minLength: 1 }) })
    })
    .post('/reject/:id', async ({ params: { id }, user, set }) => {
        const rejecterId = String((user as any).id);
        try {
            const requesterId = await FriendsService.getPendingRequester(id, rejecterId);
            await FriendsService.rejectFriendRequest(id, rejecterId);
            // The requester's pending list and the rejecter's other clients refresh live.
            void relayToUsers(
                requesterId ? [requesterId, rejecterId] : [rejecterId],
                'friend:request-rejected',
                { requestId: id, fromUserId: rejecterId, toUserId: requesterId }
            );
            return { success: true };
        } catch (err: any) {
            set.status = 400;
            return { message: err.message };
        }
    })
    .delete('/:friendId', async ({ params: { friendId }, user, set }) => {
        const removerId = String((user as any).id);
        try {
            const removed = await FriendsService.removeFriend(removerId, friendId);
            if (removed > 0) {
                // Both users drop each other from their friend lists, on every client.
                void relayToUsers([friendId, removerId], 'friend:removed', {
                    fromUserId: removerId,
                    friendId
                });
            }
            return { success: true };
        } catch (err: any) {
            set.status = 500;
            return { message: err.message };
        }
    });
