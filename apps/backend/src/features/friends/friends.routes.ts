
import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { JWT_SECRET } from '../../config/jwt';
import { FriendsService } from './friends.service';
import { sendPushToUsers } from '@vext/database';
import { relayToUsers } from '../../services/wsRelay';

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
        try {
            await FriendsService.rejectFriendRequest(id, (user as any).id);
            return { success: true };
        } catch (err: any) {
            set.status = 400;
            return { message: err.message };
        }
    })
    .delete('/:friendId', async ({ params: { friendId }, user, set }) => {
        try {
            await FriendsService.removeFriend((user as any).id, friendId);
            return { success: true };
        } catch (err: any) {
            set.status = 500;
            return { message: err.message };
        }
    });
