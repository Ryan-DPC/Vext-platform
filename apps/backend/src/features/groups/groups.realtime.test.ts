import { afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { createHmac } from 'crypto';

const SECRET = 'test-secret-'.padEnd(40, 'x');
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(payload: unknown) {
    const h = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ typ: 'access', exp: Math.floor(Date.now() / 1000) + 3600, ...(payload as object) })}`;
    return `${h}.${createHmac('sha256', SECRET).update(h).digest('base64url')}`;
}

const OWNER_ID = '0000000000000000000000a1';
const MEMBER_ID = '0000000000000000000000b2';
const GROUP_ID = '0000000000000000000000e1';
const ownerToken = token({ id: OWNER_ID, username: 'Owner#0001', isAdmin: false });
const memberToken = token({ id: MEMBER_ID, username: 'Member#0002', isAdmin: false });

const GROUP_AFTER_INVITE = {
    id: GROUP_ID,
    name: 'Alpha Squad',
    description: 'Team chat',
    owner_id: OWNER_ID,
    members: [
        { id: OWNER_ID, username: 'Owner#0001', profile_pic: '/public/avatars/a.png', status: 'online', current_game: null, is_online: true },
        { id: MEMBER_ID, username: 'Member#0002', profile_pic: '/public/avatars/b.png', status: 'offline', current_game: null, is_online: false }
    ],
    icon_url: null
};

const GROUP_AFTER_LEAVE = {
    id: GROUP_ID,
    name: 'Alpha Squad',
    description: 'Team chat',
    owner_id: OWNER_ID,
    members: [
        { id: OWNER_ID, username: 'Owner#0001', profile_pic: '/public/avatars/a.png', status: 'online', current_game: null, is_online: true }
    ],
    icon_url: null
};

let app: any;
let wsRelay: typeof import('../../services/wsRelay');
let GroupsService: typeof import('./groups.service').GroupsService;

beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    wsRelay = await import('../../services/wsRelay');
    GroupsService = (await import('./groups.service')).GroupsService;
    app = (await import('./groups.routes')).groupsRoutes;
});

function jsonRequest(path: string, method: string, tok: string, body?: unknown) {
    const headers: Record<string, string> = { Authorization: `Bearer ${tok}` };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
    }
    return app.handle(new Request(`http://localhost/api/groups${path}`, init));
}

describe('groups lifecycle real-time relays', () => {
    const spies: Array<{ mockRestore: () => void }> = [];
    const track = <T extends { mockRestore: () => void }>(spy: T): T => {
        spies.push(spy);
        return spy;
    };

    afterEach(() => {
        for (const s of spies.splice(0)) {
            s.mockRestore();
        }
    });

    test('POST /create relays group:member-joined to creator', async () => {
        track(spyOn(GroupsService, 'createGroup').mockResolvedValue({ _id: GROUP_ID } as any));
        track(spyOn(GroupsService, 'getGroup').mockResolvedValue(GROUP_AFTER_LEAVE as any));
        const relaySpy = track(spyOn(wsRelay, 'relayToUsers').mockImplementation(async () => true));

        const res = await jsonRequest('/create', 'POST', ownerToken, { name: 'Alpha Squad' });
        expect(res.status).toBe(200);
        expect(relaySpy).toHaveBeenCalledWith([OWNER_ID], 'group:member-joined', {
            groupId: GROUP_ID,
            memberId: OWNER_ID,
            inviterId: OWNER_ID,
            group: GROUP_AFTER_LEAVE
        });
    });

    test('POST /:groupId/invite relays group:member-joined to all group members including invitee', async () => {
        track(spyOn(GroupsService, 'inviteMember').mockResolvedValue(GROUP_AFTER_INVITE as any));
        const relaySpy = track(spyOn(wsRelay, 'relayToUsers').mockImplementation(async () => true));

        const res = await jsonRequest(`/${GROUP_ID}/invite`, 'POST', ownerToken, { friendId: MEMBER_ID });
        expect(res.status).toBe(200);
        expect(relaySpy).toHaveBeenCalledWith([OWNER_ID, MEMBER_ID], 'group:member-joined', {
            groupId: GROUP_ID,
            memberId: MEMBER_ID,
            inviterId: OWNER_ID,
            group: GROUP_AFTER_INVITE
        });
    });

    test('POST /:groupId/invite notifies the added member with a bell notification and a push', async () => {
        const database = await import('@vext/database');
        track(spyOn(GroupsService, 'inviteMember').mockResolvedValue(GROUP_AFTER_INVITE as any));
        track(spyOn(wsRelay, 'relayToUsers').mockImplementation(async () => true));
        const createSpy = track(
            spyOn(database.Notifications, 'create').mockImplementation(async (userId: string, input: any) => ({ id: 'n1', userId, ...input }) as any)
        );
        const pushSpy = track(spyOn(database, 'sendPushToUsers').mockImplementation(async () => undefined as any));

        const res = await jsonRequest(`/${GROUP_ID}/invite`, 'POST', ownerToken, { friendId: MEMBER_ID });
        expect(res.status).toBe(200);
        await Bun.sleep(0);

        expect(createSpy).toHaveBeenCalledWith(MEMBER_ID, {
            title: 'Nouveau groupe',
            message: 'Owner#0001 vous a ajouté au groupe « Alpha Squad ».',
            type: 'invite',
            actionUrl: `/social?group=${GROUP_ID}`
        });
        expect(pushSpy).toHaveBeenCalledWith([MEMBER_ID], {
            kind: 'group-invite',
            groupId: GROUP_ID,
            groupName: 'Alpha Squad',
            fromUsername: 'Owner#0001'
        });
    });

    test('POST /:groupId/leave relays group:member-left to remaining members and leaving user', async () => {
        track(
            spyOn(GroupsService, 'leaveGroup').mockResolvedValue({
                groupId: GROUP_ID,
                remainingMemberIds: [OWNER_ID],
                group: GROUP_AFTER_LEAVE
            })
        );
        const relaySpy = track(spyOn(wsRelay, 'relayToUsers').mockImplementation(async () => true));

        const res = await jsonRequest(`/${GROUP_ID}/leave`, 'POST', memberToken);
        expect(res.status).toBe(200);
        expect(relaySpy).toHaveBeenCalledWith([OWNER_ID, MEMBER_ID], 'group:member-left', {
            groupId: GROUP_ID,
            userId: MEMBER_ID,
            group: GROUP_AFTER_LEAVE
        });
    });

    test('DELETE /:groupId relays group:deleted to all former members', async () => {
        track(
            spyOn(GroupsService, 'deleteGroup').mockResolvedValue({
                groupId: GROUP_ID,
                memberIds: [OWNER_ID, MEMBER_ID]
            })
        );
        const relaySpy = track(spyOn(wsRelay, 'relayToUsers').mockImplementation(async () => true));

        const res = await jsonRequest(`/${GROUP_ID}`, 'DELETE', ownerToken);
        expect(res.status).toBe(200);
        expect(relaySpy).toHaveBeenCalledWith([OWNER_ID, MEMBER_ID], 'group:deleted', {
            groupId: GROUP_ID,
            deletedBy: OWNER_ID
        });
    });

    test('DELETE /:groupId failure returns 403 and does not relay', async () => {
        track(
            spyOn(GroupsService, 'deleteGroup').mockImplementation(async () => {
                throw new Error('Only the owner can delete the group');
            })
        );
        const relaySpy = track(spyOn(wsRelay, 'relayToUsers').mockImplementation(async () => true));

        const res = await jsonRequest(`/${GROUP_ID}`, 'DELETE', memberToken);
        expect(res.status).toBe(403);
        expect(relaySpy).not.toHaveBeenCalled();
    });
});
