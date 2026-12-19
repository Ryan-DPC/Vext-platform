import { afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { createHmac } from 'crypto';
import * as database from '@vext/database';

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
let GroupInviteError: typeof import('./groups.service').GroupInviteError;

beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    wsRelay = await import('../../services/wsRelay');
    ({ GroupsService, GroupInviteError } = await import('./groups.service'));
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

    test('POST /:groupId/invite sends a DM invite link without relaying group:member-joined', async () => {
        track(
            spyOn(GroupsService, 'inviteMember').mockResolvedValue({
                invite: {
                    token: 'inviteTok123',
                    url: 'https://hoopslive.ch/vext/#/groups/invite/inviteTok123',
                    groupId: GROUP_ID,
                    groupName: 'Alpha Squad',
                    inviterId: OWNER_ID,
                    inviteeId: MEMBER_ID,
                    status: 'pending',
                    expiresAt: '2026-12-24T00:00:00.000Z'
                },
                dmMessage: {
                    id: 'dm-1',
                    content: 'Invitation à rejoindre le groupe « Alpha Squad » : https://hoopslive.ch/vext/#/groups/invite/inviteTok123',
                    image_url: null,
                    audio_url: null,
                    audio_duration_ms: null,
                    sticker_id: null,
                    created_at: new Date('2026-12-17T00:00:00.000Z')
                },
                group: GROUP_AFTER_LEAVE
            })
        );
        const relaySpy = track(spyOn(wsRelay, 'relayToUsers').mockImplementation(async () => true));
        const pushSpy = track(spyOn(database, 'sendPushToUsers').mockResolvedValue(0 as any));

        const res = await jsonRequest(`/${GROUP_ID}/invite`, 'POST', ownerToken, { friendId: MEMBER_ID });
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.invited).toBe(true);
        expect(body.invite.token).toBe('inviteTok123');
        expect(relaySpy).toHaveBeenCalledTimes(1);
        expect(relaySpy).toHaveBeenCalledWith(
            [MEMBER_ID],
            'chat:message-received',
            expect.objectContaining({
                id: 'dm-1',
                from_user_id: OWNER_ID,
                to_user_id: MEMBER_ID,
                from_username: 'Owner#0001',
                is_from_me: false
            })
        );
        expect(pushSpy).toHaveBeenCalledTimes(1);
    });

    test('GET /invites/:token returns preview and forwards custom HTTP status on errors', async () => {
        track(
            spyOn(GroupsService, 'getInvite').mockResolvedValue({
                token: 'inviteTok123',
                status: 'pending',
                canRespond: true,
                isInviter: false,
                group: { id: GROUP_ID, name: 'Alpha Squad', memberCount: 1 },
                inviter: { id: OWNER_ID, username: 'Owner#0001' },
                expiresAt: '2026-12-24T00:00:00.000Z'
            })
        );
        const res = await jsonRequest('/invites/inviteTok123', 'GET', memberToken);
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ token: 'inviteTok123', status: 'pending', canRespond: true });

        track(
            spyOn(GroupsService, 'getInvite').mockImplementation(async () => {
                throw new GroupInviteError(403, 'Accès refusé');
            })
        );
        const forbidden = await jsonRequest('/invites/inviteTok123', 'GET', memberToken);
        expect(forbidden.status).toBe(403);
    });

    test('POST /invites/:token/accept relays group:member-joined to all group members', async () => {
        track(
            spyOn(GroupsService, 'acceptInvite').mockResolvedValue({
                group: GROUP_AFTER_INVITE,
                inviterId: OWNER_ID,
                token: 'inviteTok123',
                status: 'accepted'
            })
        );
        const relaySpy = track(spyOn(wsRelay, 'relayToUsers').mockImplementation(async () => true));

        const res = await jsonRequest('/invites/inviteTok123/accept', 'POST', memberToken);
        expect(res.status).toBe(200);
        expect(relaySpy).toHaveBeenCalledWith([OWNER_ID, MEMBER_ID], 'group:member-joined', {
            groupId: GROUP_ID,
            memberId: MEMBER_ID,
            inviterId: OWNER_ID,
            group: GROUP_AFTER_INVITE
        });
    });

    test('POST /:groupId/invite sends the invitee a bell notification and a push pointing to the invite', async () => {
        const database = await import('@vext/database');
        track(
            spyOn(GroupsService, 'inviteMember').mockResolvedValue({
                invite: {
                    token: 'inviteTok123',
                    url: 'https://hoopslive.ch/vext/#/groups/invite/inviteTok123',
                    groupId: GROUP_ID,
                    groupName: 'Alpha Squad',
                    inviterId: OWNER_ID,
                    inviteeId: MEMBER_ID,
                    status: 'pending',
                    expiresAt: '2026-12-24T00:00:00.000Z'
                },
                dmMessage: {
                    id: 'dm-1',
                    content: 'Invitation à rejoindre le groupe « Alpha Squad » : https://hoopslive.ch/vext/#/groups/invite/inviteTok123',
                    image_url: null,
                    audio_url: null,
                    audio_duration_ms: null,
                    sticker_id: null,
                    created_at: new Date('2026-12-17T00:00:00.000Z')
                },
                group: GROUP_AFTER_LEAVE
            })
        );
        track(spyOn(wsRelay, 'relayToUsers').mockImplementation(async () => true));
        const createSpy = track(
            spyOn(database.Notifications, 'create').mockImplementation(async (userId: string, input: any) => ({ id: 'n1', userId, ...input }) as any)
        );
        const pushSpy = track(spyOn(database, 'sendPushToUsers').mockImplementation(async () => undefined as any));

        const res = await jsonRequest(`/${GROUP_ID}/invite`, 'POST', ownerToken, { friendId: MEMBER_ID });
        expect(res.status).toBe(200);
        await Bun.sleep(0);

        expect(createSpy).toHaveBeenCalledWith(MEMBER_ID, {
            title: 'Invitation de groupe',
            message: 'Owner#0001 vous invite à rejoindre le groupe « Alpha Squad ».',
            type: 'invite',
            actionUrl: '/groups/invite/inviteTok123'
        });
        expect(pushSpy).toHaveBeenCalledWith([MEMBER_ID], {
            kind: 'group-invite',
            groupId: GROUP_ID,
            groupName: 'Alpha Squad',
            fromUserId: OWNER_ID,
            fromUsername: 'Owner#0001'
        });
    });

    test('POST /invites/:token/decline returns declined status without relaying group:member-joined', async () => {
        track(
            spyOn(GroupsService, 'declineInvite').mockResolvedValue({
                token: 'inviteTok123',
                status: 'declined',
                groupId: GROUP_ID
            })
        );
        const relaySpy = track(spyOn(wsRelay, 'relayToUsers').mockImplementation(async () => true));

        const res = await jsonRequest('/invites/inviteTok123/decline', 'POST', memberToken);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ success: true, status: 'declined' });
        expect(relaySpy).not.toHaveBeenCalled();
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
