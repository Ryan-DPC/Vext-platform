import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { Notifications } from '@vext/database';
import { JWT_SECRET } from '../../config/jwt';
import { ObjectIdString } from '../../utils/validation';

export interface NotificationStore {
    list: typeof Notifications.list;
    markRead: typeof Notifications.markRead;
    markAllRead: typeof Notifications.markAllRead;
    remove: typeof Notifications.remove;
    removeAll: typeof Notifications.removeAll;
}

/**
 * GET    /api/notifications            : the user's latest notifications, newest first.
 * POST   /api/notifications/:id/read   : marks one notification as read.
 * POST   /api/notifications/read-all   : marks every notification as read.
 * DELETE /api/notifications/:id        : deletes one notification.
 * DELETE /api/notifications            : deletes every notification of the user.
 */
export function createNotificationsRoutes(store: NotificationStore = Notifications) {
    return new Elysia({ prefix: '/api/notifications' })
        .use(jwt({ name: 'jwt', secret: JWT_SECRET }))
        .derive(async ({ headers, jwt }) => {
            const h = headers['authorization'];
            if (!h || !h.startsWith('Bearer ')) return { user: null as any };
            const payload = await jwt.verify(h.slice(7));
            return { user: (payload || null) as any };
        })
        .onBeforeHandle(({ user, set }) => {
            if (!user?.id) {
                set.status = 401;
                return { message: 'Unauthorized' };
            }
        })
        .get('/', async ({ user }) => store.list(String(user.id)))
        .post('/read-all', async ({ user }) => ({ success: true, updated: await store.markAllRead(String(user.id)) }))
        .post('/:id/read', async ({ user, params }) => ({ success: true, updated: await store.markRead(String(user.id), params.id) }), {
            params: t.Object({ id: ObjectIdString() })
        })
        .delete('/', async ({ user }) => ({ success: true, deleted: await store.removeAll(String(user.id)) }))
        .delete('/:id', async ({ user, params, set }) => {
            const removed = await store.remove(String(user.id), params.id);
            if (!removed) set.status = 404;
            return { success: removed };
        }, {
            params: t.Object({ id: ObjectIdString() })
        });
}

export const notificationsRoutes = createNotificationsRoutes();
