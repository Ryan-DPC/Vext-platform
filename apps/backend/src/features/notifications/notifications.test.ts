import { beforeAll, describe, expect, test } from 'bun:test';
import { createHmac } from 'crypto';
import type { NotificationDto, NotificationInput } from '@vext/database';
import type { NotificationDeps } from './notifications.service';
import { walletNotification } from '../finance/walletNotification';

// Same secret as the other route tests: the config/jwt module is shared by the test process.
const SECRET = 'test-secret-'.padEnd(40, 'x');
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(payload: unknown) {
    const h = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ typ: 'access', exp: Math.floor(Date.now() / 1000) + 3600, ...(payload as object) })}`;
    return `${h}.${createHmac('sha256', SECRET).update(h).digest('base64url')}`;
}

const USER_ID = '000000000000000000000001';
const OTHER_ID = '000000000000000000000002';
const N1 = '0000000000000000000000a1';
const N2 = '0000000000000000000000a2';

/** In-memory store mirroring the persistence rules of the database helper. */
function memoryStore() {
    const rows: Array<NotificationDto & { userId: string }> = [
        { userId: USER_ID, id: N1, title: 'A', message: 'a', type: 'info', read: false, timestamp: '2026-12-12T10:00:00.000Z' },
        { userId: USER_ID, id: N2, title: 'B', message: 'b', type: 'success', read: false, timestamp: '2026-12-12T11:00:00.000Z' },
        { userId: OTHER_ID, id: '0000000000000000000000b1', title: 'C', message: 'c', type: 'info', read: false, timestamp: '2026-12-12T12:00:00.000Z' }
    ];
    return {
        rows,
        list: async (userId: string) => rows.filter((r) => r.userId === userId).map(({ userId: _, ...dto }) => dto),
        markRead: async (userId: string, id: string) => {
            const row = rows.find((r) => r.userId === userId && r.id === id && !r.read);
            if (row) row.read = true;
            return Boolean(row);
        },
        markAllRead: async (userId: string) => {
            const unread = rows.filter((r) => r.userId === userId && !r.read);
            unread.forEach((r) => { r.read = true; });
            return unread.length;
        },
        removeAll: async (userId: string) => {
            const before = rows.length;
            for (let i = rows.length - 1; i >= 0; i--) if (rows[i]!.userId === userId) rows.splice(i, 1);
            return before - rows.length;
        },
        remove: async (userId: string, id: string) => {
            const index = rows.findIndex((r) => r.userId === userId && r.id === id);
            if (index >= 0) rows.splice(index, 1);
            return index >= 0;
        }
    };
}

let createRoutes: typeof import('./notifications.routes').createNotificationsRoutes;
let notifyUser: typeof import('./notifications.service').notifyUser;
let NOTIFICATION_EVENT: string;
beforeAll(async () => {
    // config/jwt validates the secret at import time, so modules using it are loaded after setting it.
    process.env.JWT_SECRET = SECRET;
    createRoutes = (await import('./notifications.routes')).createNotificationsRoutes;
    ({ notifyUser, NOTIFICATION_EVENT } = await import('./notifications.service'));
});

const call = (app: any, method: string, path: string, tok: string | null = token({ id: USER_ID })) =>
    app.handle(new Request(`http://localhost/api/notifications${path}`, {
        method,
        headers: tok ? { Authorization: `Bearer ${tok}` } : {}
    }));

describe('notifications API', () => {
    test('requires a signed-in user', async () => {
        const res = await call(createRoutes(memoryStore() as any), 'GET', '', null);
        expect(res.status).toBe(401);
    });

    test('lists only the notifications of the signed-in user', async () => {
        const res = await call(createRoutes(memoryStore() as any), 'GET', '');
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.map((n: NotificationDto) => n.id).sort()).toEqual([N1, N2]);
    });

    test('mark all as read is persisted: a reload returns no unread notification', async () => {
        const store = memoryStore();
        const app = createRoutes(store as any);
        const res = await call(app, 'POST', '/read-all');
        expect(await res.json()).toEqual({ success: true, updated: 2 });
        const reloaded = await (await call(app, 'GET', '')).json();
        expect(reloaded.every((n: NotificationDto) => n.read)).toBe(true);
        expect(store.rows.find((r) => r.userId === OTHER_ID)!.read).toBe(false);
    });

    test('marks a single notification as read', async () => {
        const store = memoryStore();
        const res = await call(createRoutes(store as any), 'POST', `/${N1}/read`);
        expect(await res.json()).toEqual({ success: true, updated: true });
        expect(store.rows.find((r) => r.id === N1)!.read).toBe(true);
        expect(store.rows.find((r) => r.id === N2)!.read).toBe(false);
    });

    test('rejects a malformed id', async () => {
        const res = await call(createRoutes(memoryStore() as any), 'POST', '/not-an-id/read');
        expect(res.status).toBeGreaterThanOrEqual(400);
        expect(res.status).toBeLessThan(500);
    });

    test("cannot delete another user's notification", async () => {
        const res = await call(createRoutes(memoryStore() as any), 'DELETE', '/0000000000000000000000b1');
        expect(res.status).toBe(404);
    });
});

describe('notification deletion', () => {
    test('deletes one notification of the user', async () => {
        const store = memoryStore();
        const res = await call(createRoutes(store as any), 'DELETE', `/${N1}`);
        expect(await res.json()).toEqual({ success: true });
        expect(store.rows.map((r) => r.id)).not.toContain(N1);
    });

    test("delete all only removes the signed-in user's notifications", async () => {
        const store = memoryStore();
        const app = createRoutes(store as any);
        const res = await call(app, 'DELETE', '');
        expect(await res.json()).toEqual({ success: true, deleted: 2 });
        expect(await (await call(app, 'GET', '')).json()).toEqual([]);
        expect(store.rows.filter((r) => r.userId === OTHER_ID)).toHaveLength(1);
    });
});

describe('welcome notifications', () => {
    test('point new accounts to the library and the integrations, never the store', async () => {
        const { sendWelcomeNotifications, WELCOME_NOTIFICATIONS } = await import('./welcome');
        const sent: NotificationInput[] = [];
        await sendWelcomeNotifications(USER_ID, async (_id, input) => { sent.push(input); return null; });
        expect(sent.map((n) => n.actionUrl).sort()).toEqual(['/library', '/settings?tab=Integrations']);
        expect(sent.every((n) => n.dedupeKey)).toBe(true);
        expect(WELCOME_NOTIFICATIONS.some((n) => /boutique|\/store/i.test(`${n.message}${n.actionUrl}`))).toBe(false);
        // The library tip is created last, so it is the newest one on top of the list.
        expect(sent.at(-1)!.actionUrl).toBe('/library');
    });
});

describe('notifyUser', () => {
    const saved: NotificationDto = { id: N1, title: 'T', message: 'M', type: 'info', read: false, timestamp: '2026-12-12T10:00:00.000Z' };

    test('persists first, then pushes the stored notification live', async () => {
        const calls: string[] = [];
        const deps: NotificationDeps = {
            create: async (userId: string, input: NotificationInput) => { calls.push(`create:${userId}:${input.title}`); return saved; },
            relay: async (ids, type, data) => { calls.push(`relay:${ids.join(',')}:${type}:${(data as NotificationDto).id}`); return true; }
        };
        expect(await notifyUser(USER_ID, { title: 'T', message: 'M' }, deps)).toEqual(saved);
        expect(calls).toEqual([`create:${USER_ID}:T`, `relay:${USER_ID}:${NOTIFICATION_EVENT}:${N1}`]);
    });

    test('a duplicate event is neither stored twice nor pushed', async () => {
        let relayed = false;
        const deps: NotificationDeps = { create: async () => null, relay: async () => { relayed = true; return true; } };
        expect(await notifyUser(USER_ID, { title: 'T', message: 'M', dedupeKey: 'k' }, deps)).toBeNull();
        expect(relayed).toBe(false);
    });

    test('never throws when the database fails', async () => {
        const deps: NotificationDeps = { create: async () => { throw new Error('db down'); }, relay: async () => true };
        expect(await notifyUser(USER_ID, { title: 'T', message: 'M' }, deps)).toBeNull();
    });
});

describe('wallet notifications', () => {
    test('a deposit becomes a persistent notification keyed by its transaction', () => {
        const n = walletNotification({ type: 'deposit', amount: 12.5, currency: 'chf', transactionId: 'tx1' });
        expect(n).toMatchObject({ title: 'Portefeuille crédité', type: 'success', actionUrl: '/wallet', dedupeKey: 'wallet:deposit:tx1' });
        expect(n!.message).toContain('12.50 CHF');
    });

    test('UI-only events do not create notifications', () => {
        expect(walletNotification({ type: 'connect_updated', payoutsEnabled: false })).toBeNull();
        expect(walletNotification({ type: 'unknown' })).toBeNull();
    });
});
