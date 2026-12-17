import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from 'bun:test';
import mongoose from 'mongoose';
import { UserModel } from '@vext/database';
import { FriendModel } from '../friends/friends.model';
import MessageModel from '../chat/chat.model';
import GroupModel from './group.model';
import GroupMessageModel from './groupMessage.model';
import GroupInviteModel from './groupInvite.model';

const SECRET = 'test-secret-'.padEnd(40, 'x');
const GROUP_ID = '507f1f77bcf86cd799439001';
const INVITER_ID = '507f1f77bcf86cd799439011';
const INVITEE_ID = '507f1f77bcf86cd799439022';
const OUTSIDER_ID = '507f1f77bcf86cd799439099';

let GroupsService: typeof import('./groups.service').GroupsService;
let GroupInviteError: typeof import('./groups.service').GroupInviteError;

beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    ({ GroupsService, GroupInviteError } = await import('./groups.service'));
});

describe('GroupsService.inviteMember', () => {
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

    test('rejects an invalid invitee ObjectId without querying DB', async () => {
        const findSpy = track(spyOn(GroupModel, 'findById'));

        await expect(
            GroupsService.inviteMember(GROUP_ID, INVITER_ID, 'not-an-object-id')
        ).rejects.toThrow('User not found');

        expect(findSpy).not.toHaveBeenCalled();
    });

    test('rejects when invitee does not exist in UserModel', async () => {
        const groupDoc = {
            _id: new mongoose.Types.ObjectId(GROUP_ID),
            owner_id: new mongoose.Types.ObjectId(INVITER_ID),
            members: [new mongoose.Types.ObjectId(INVITER_ID)],
            save: mock(async () => {})
        };

        track(spyOn(GroupModel, 'findById').mockResolvedValue(groupDoc as any));
        track(
            spyOn(UserModel, 'findById').mockImplementation((() => ({
                select: () => ({ lean: async () => null })
            })) as any)
        );
        const friendExistsSpy = track(spyOn(FriendModel, 'exists'));

        await expect(
            GroupsService.inviteMember(GROUP_ID, INVITER_ID, INVITEE_ID)
        ).rejects.toThrow('User not found');

        expect(friendExistsSpy).not.toHaveBeenCalled();
    });

    test('rejects when there is no accepted friendship row in FriendModel', async () => {
        const saveMock = mock(async () => {});
        const groupDoc = {
            _id: new mongoose.Types.ObjectId(GROUP_ID),
            owner_id: new mongoose.Types.ObjectId(INVITER_ID),
            members: [new mongoose.Types.ObjectId(INVITER_ID)],
            save: saveMock
        };

        track(spyOn(GroupModel, 'findById').mockResolvedValue(groupDoc as any));
        track(
            spyOn(UserModel, 'findById').mockImplementation((() => ({
                select: () => ({ lean: async () => ({ _id: INVITEE_ID }) })
            })) as any)
        );
        const friendExistsSpy = track(spyOn(FriendModel, 'exists').mockResolvedValue(null));

        await expect(
            GroupsService.inviteMember(GROUP_ID, INVITER_ID, INVITEE_ID)
        ).rejects.toThrow('User must be friends with at least one group member');

        expect(friendExistsSpy).toHaveBeenCalledWith({
            user_id: INVITEE_ID,
            friend_id: { $in: groupDoc.members },
            status: 'accepted'
        });
        expect(saveMock).not.toHaveBeenCalled();
    });

    test('creates a pending invite and sends a DM invite link without adding invitee to members', async () => {
        const inviterOid = new mongoose.Types.ObjectId(INVITER_ID);
        let groupSaved = false;
        const groupDoc = {
            _id: new mongoose.Types.ObjectId(GROUP_ID),
            name: 'Squad',
            description: 'Team chat',
            owner_id: inviterOid,
            members: [inviterOid],
            created_at: new Date('2026-12-15T10:00:00Z'),
            updated_at: new Date('2026-12-15T10:05:00Z'),
            save: mock(async () => {
                groupSaved = true;
            })
        };

        const populatedGroup = {
            _id: groupDoc._id,
            name: groupDoc.name,
            description: groupDoc.description,
            owner_id: inviterOid,
            members: [
                {
                    _id: inviterOid,
                    username: 'Alice#0001',
                    profile_pic: '/public/avatars/a.png',
                    socket_id: 'sock-1',
                    is_bot: false,
                    presence: { status: 'online', updated_at: new Date() }
                }
            ],
            icon_url: null,
            created_at: groupDoc.created_at,
            updated_at: groupDoc.updated_at
        };

        let callCount = 0;
        track(
            spyOn(GroupModel, 'findById').mockImplementation((() => {
                callCount += 1;
                if (callCount === 1) {
                    return Promise.resolve(groupDoc) as any;
                }
                return {
                    populate: () => ({
                        lean: async () => populatedGroup
                    })
                } as any;
            }) as any)
        );

        track(
            spyOn(UserModel, 'findById').mockImplementation((() => ({
                select: () => ({ lean: async () => ({ _id: INVITEE_ID }) })
            })) as any)
        );
        track(spyOn(FriendModel, 'exists').mockResolvedValue({ _id: 'friend-row-1' } as any));
        track(spyOn(GroupInviteModel, 'findOne').mockResolvedValue(null as any));

        let createdInviteInput: any = null;
        track(
            spyOn(GroupInviteModel, 'create').mockImplementation((async (doc: any) => {
                createdInviteInput = doc;
                return {
                    ...doc,
                    _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439088')
                };
            }) as any)
        );

        let createdDmInput: any = null;
        track(
            spyOn(MessageModel, 'create').mockImplementation((async (doc: any) => {
                createdDmInput = doc;
                return {
                    _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439077'),
                    content: doc.content,
                    created_at: new Date('2026-12-16T12:00:00Z')
                };
            }) as any)
        );

        const result = await GroupsService.inviteMember(GROUP_ID, INVITER_ID, INVITEE_ID);

        expect(groupSaved).toBe(false);
        expect(groupDoc.members.map((m) => m.toString())).toEqual([INVITER_ID]);
        expect(createdInviteInput.status).toBe('pending');
        expect(createdInviteInput.token).toMatch(/^[A-Za-z0-9_-]{12,}$/);
        expect(createdDmInput.from_user).toBe(INVITER_ID);
        expect(createdDmInput.to_user).toBe(INVITEE_ID);
        expect(createdDmInput.content).toContain(`/#/groups/invite/${createdInviteInput.token}`);
        expect(result.invite).toMatchObject({
            token: createdInviteInput.token,
            groupId: GROUP_ID,
            groupName: 'Squad',
            inviterId: INVITER_ID,
            inviteeId: INVITEE_ID,
            status: 'pending'
        });
        expect(result.group.id).toBe(GROUP_ID);
        expect(result.group.members).toHaveLength(1);
    });

    test('reuses an existing non-expired pending invite and sends a fresh DM link', async () => {
        const inviterOid = new mongoose.Types.ObjectId(INVITER_ID);
        const groupDoc = {
            _id: new mongoose.Types.ObjectId(GROUP_ID),
            name: 'Squad',
            owner_id: inviterOid,
            members: [inviterOid]
        };

        let findCalls = 0;
        track(
            spyOn(GroupModel, 'findById').mockImplementation((() => {
                findCalls += 1;
                if (findCalls === 1) return Promise.resolve(groupDoc) as any;
                return {
                    populate: () => ({
                        lean: async () => ({
                            _id: groupDoc._id,
                            name: 'Squad',
                            owner_id: inviterOid,
                            members: [{ _id: inviterOid, username: 'Alice#0001' }]
                        })
                    })
                } as any;
            }) as any)
        );
        track(
            spyOn(UserModel, 'findById').mockImplementation((() => ({
                select: () => ({ lean: async () => ({ _id: INVITEE_ID }) })
            })) as any)
        );
        track(spyOn(FriendModel, 'exists').mockResolvedValue({ _id: 'friend-row-1' } as any));

        let inviteSaved = false;
        const existingInvite = {
            token: 'existingToken1234',
            group_id: groupDoc._id,
            inviter_id: inviterOid,
            invitee_id: new mongoose.Types.ObjectId(INVITEE_ID),
            status: 'pending',
            expires_at: new Date(Date.now() + 60_000),
            save: mock(async () => {
                inviteSaved = true;
            })
        };
        track(spyOn(GroupInviteModel, 'findOne').mockResolvedValue(existingInvite as any));
        const createInviteSpy = track(spyOn(GroupInviteModel, 'create'));
        track(
            spyOn(MessageModel, 'create').mockImplementation((async (doc: any) => ({
                _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439078'),
                content: doc.content,
                created_at: new Date('2026-12-16T12:05:00Z')
            })) as any)
        );

        const result = await GroupsService.inviteMember(GROUP_ID, INVITER_ID, INVITEE_ID);
        expect(inviteSaved).toBe(true);
        expect(createInviteSpy).not.toHaveBeenCalled();
        expect(result.invite.token).toBe('existingToken1234');
        expect(result.dmMessage.content).toContain('/#/groups/invite/existingToken1234');
    });
});

describe('GroupsService invite token preview, accept & decline', () => {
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

    test('getInvite rejects unknown/malformed tokens and third-party users', async () => {
        await expect(GroupsService.getInvite('bad!', INVITEE_ID)).rejects.toThrow('Invitation introuvable');

        const inviteRow = {
            token: 'validToken123456',
            status: 'pending',
            expires_at: new Date(Date.now() + 60_000),
            invitee_id: new mongoose.Types.ObjectId(INVITEE_ID),
            inviter_id: { _id: new mongoose.Types.ObjectId(INVITER_ID), username: 'Alice#0001' },
            group_id: {
                _id: new mongoose.Types.ObjectId(GROUP_ID),
                name: 'Squad',
                description: 'Desc',
                members: [new mongoose.Types.ObjectId(INVITER_ID)]
            }
        };

        track(
            spyOn(GroupInviteModel, 'findOne').mockImplementation((() => ({
                populate: () => ({
                    populate: () => ({
                        lean: async () => inviteRow
                    })
                })
            })) as any)
        );

        await expect(GroupsService.getInvite('validToken123456', OUTSIDER_ID)).rejects.toThrow(
            'Accès refusé à cette invitation'
        );

        const preview = await GroupsService.getInvite('validToken123456', INVITEE_ID);
        expect(preview).toMatchObject({
            token: 'validToken123456',
            status: 'pending',
            canRespond: true,
            isInviter: false,
            group: { id: GROUP_ID, name: 'Squad', memberCount: 1 },
            inviter: { id: INVITER_ID, username: 'Alice#0001' }
        });
    });

    test('acceptInvite adds invitee to group members and marks invite accepted', async () => {
        const inviterOid = new mongoose.Types.ObjectId(INVITER_ID);
        const inviteeOid = new mongoose.Types.ObjectId(INVITEE_ID);
        const inviteDoc = {
            token: 'acceptToken123456',
            group_id: new mongoose.Types.ObjectId(GROUP_ID),
            inviter_id: inviterOid,
            invitee_id: inviteeOid,
            status: 'pending' as string,
            expires_at: new Date(Date.now() + 60_000),
            responded_at: null as Date | null,
            save: mock(async () => {})
        };
        const groupDoc = {
            _id: new mongoose.Types.ObjectId(GROUP_ID),
            name: 'Squad',
            owner_id: inviterOid,
            members: [inviterOid],
            save: mock(async () => {})
        };
        const populatedGroup = {
            _id: groupDoc._id,
            name: 'Squad',
            owner_id: inviterOid,
            members: [
                { _id: inviterOid, username: 'Alice#0001', socket_id: 's1', is_bot: false },
                { _id: inviteeOid, username: 'Bob#0002', socket_id: 's2', is_bot: false }
            ],
            created_at: new Date(),
            updated_at: new Date()
        };

        track(spyOn(GroupInviteModel, 'findOne').mockResolvedValue(inviteDoc as any));
        let findCalls = 0;
        track(
            spyOn(GroupModel, 'findById').mockImplementation((() => {
                findCalls += 1;
                if (findCalls === 1) return Promise.resolve(groupDoc) as any;
                return {
                    populate: () => ({
                        lean: async () => populatedGroup
                    })
                } as any;
            }) as any)
        );

        const res = await GroupsService.acceptInvite('acceptToken123456', INVITEE_ID);
        expect(groupDoc.members.map((m) => m.toString())).toEqual([INVITER_ID, INVITEE_ID]);
        expect(inviteDoc.status).toBe('accepted');
        expect(inviteDoc.responded_at).toBeInstanceOf(Date);
        expect(res.status).toBe('accepted');
        expect(res.group.members).toHaveLength(2);
    });

    test('acceptInvite rejects expired invite with 410 and declined invite with 400', async () => {
        const expiredInvite = {
            token: 'expToken12345678',
            group_id: new mongoose.Types.ObjectId(GROUP_ID),
            inviter_id: new mongoose.Types.ObjectId(INVITER_ID),
            invitee_id: new mongoose.Types.ObjectId(INVITEE_ID),
            status: 'pending',
            expires_at: new Date(Date.now() - 1000),
            save: mock(async () => {})
        };
        track(spyOn(GroupInviteModel, 'findOne').mockResolvedValue(expiredInvite as any));

        try {
            await GroupsService.acceptInvite('expToken12345678', INVITEE_ID);
            expect.unreachable();
        } catch (err: any) {
            expect(err).toBeInstanceOf(GroupInviteError);
            expect(err.status).toBe(410);
            expect(expiredInvite.status).toBe('expired');
        }

        const declinedInvite = {
            ...expiredInvite,
            status: 'declined',
            expires_at: new Date(Date.now() + 60_000)
        };
        track(spyOn(GroupInviteModel, 'findOne').mockResolvedValue(declinedInvite as any));
        await expect(GroupsService.acceptInvite('expToken12345678', INVITEE_ID)).rejects.toThrow(
            'déjà été refusée'
        );
    });

    test('declineInvite marks invite declined without touching group members', async () => {
        const inviteDoc = {
            token: 'decToken12345678',
            group_id: new mongoose.Types.ObjectId(GROUP_ID),
            inviter_id: new mongoose.Types.ObjectId(INVITER_ID),
            invitee_id: new mongoose.Types.ObjectId(INVITEE_ID),
            status: 'pending' as string,
            expires_at: new Date(Date.now() + 60_000),
            responded_at: null as Date | null,
            save: mock(async () => {})
        };
        track(spyOn(GroupInviteModel, 'findOne').mockResolvedValue(inviteDoc as any));
        const groupSaveCheck = track(spyOn(GroupModel, 'findById'));

        const res = await GroupsService.declineInvite('decToken12345678', INVITEE_ID);
        expect(inviteDoc.status).toBe('declined');
        expect(inviteDoc.responded_at).toBeInstanceOf(Date);
        expect(res).toEqual({
            token: 'decToken12345678',
            status: 'declined',
            groupId: GROUP_ID
        });
        expect(groupSaveCheck).not.toHaveBeenCalled();
    });
});

describe('GroupsService.leaveGroup', () => {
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

    test('rejects non-member and rejects group owner', async () => {
        const ownerOid = new mongoose.Types.ObjectId(INVITER_ID);
        const memberOid = new mongoose.Types.ObjectId(INVITEE_ID);
        const outsiderId = '507f1f77bcf86cd799439099';

        track(
            spyOn(GroupModel, 'findById').mockResolvedValue({
                _id: new mongoose.Types.ObjectId(GROUP_ID),
                owner_id: ownerOid,
                members: [ownerOid, memberOid],
                save: mock(async () => {})
            } as any)
        );

        await expect(GroupsService.leaveGroup(GROUP_ID, outsiderId)).rejects.toThrow(
            'You are not a member of this group'
        );

        await expect(GroupsService.leaveGroup(GROUP_ID, INVITER_ID)).rejects.toThrow(
            'Owner cannot leave the group'
        );
    });

    test('removes member, saves group, and returns remainingMemberIds + populated group', async () => {
        const ownerOid = new mongoose.Types.ObjectId(INVITER_ID);
        const memberOid = new mongoose.Types.ObjectId(INVITEE_ID);
        let saved = false;
        const groupDoc = {
            _id: new mongoose.Types.ObjectId(GROUP_ID),
            name: 'Squad',
            owner_id: ownerOid,
            members: [ownerOid, memberOid],
            save: mock(async () => {
                saved = true;
            })
        };

        const populatedGroup = {
            _id: groupDoc._id,
            name: 'Squad',
            owner_id: ownerOid,
            members: [
                {
                    _id: ownerOid,
                    username: 'Alice#0001',
                    profile_pic: '/public/avatars/a.png',
                    socket_id: 'sock-1',
                    is_bot: false,
                    presence: { status: 'online', updated_at: new Date() }
                }
            ],
            created_at: new Date('2026-12-15T10:00:00Z'),
            updated_at: new Date('2026-12-15T10:06:00Z')
        };

        let calls = 0;
        track(
            spyOn(GroupModel, 'findById').mockImplementation((() => {
                calls += 1;
                if (calls === 1) {
                    return Promise.resolve(groupDoc) as any;
                }
                return {
                    populate: () => ({
                        lean: async () => populatedGroup
                    })
                } as any;
            }) as any)
        );

        const result = await GroupsService.leaveGroup(GROUP_ID, INVITEE_ID);
        expect(saved).toBe(true);
        expect(result.groupId).toBe(GROUP_ID);
        expect(result.remainingMemberIds).toEqual([INVITER_ID]);
        expect(result.group.members).toHaveLength(1);
        expect(result.group.members[0].id).toBe(INVITER_ID);
    });
});

describe('GroupsService.deleteGroup', () => {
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

    test('rejects non-owner without deleting messages, invites, or group', async () => {
        const ownerOid = new mongoose.Types.ObjectId(INVITER_ID);
        const memberOid = new mongoose.Types.ObjectId(INVITEE_ID);
        track(
            spyOn(GroupModel, 'findById').mockResolvedValue({
                _id: new mongoose.Types.ObjectId(GROUP_ID),
                owner_id: ownerOid,
                members: [ownerOid, memberOid]
            } as any)
        );
        const delMsgsSpy = track(spyOn(GroupMessageModel, 'deleteMany'));
        const delInvitesSpy = track(spyOn(GroupInviteModel, 'deleteMany'));
        const delGrpSpy = track(spyOn(GroupModel, 'deleteOne'));

        await expect(GroupsService.deleteGroup(GROUP_ID, INVITEE_ID)).rejects.toThrow(
            'Only the owner can delete the group'
        );
        expect(delMsgsSpy).not.toHaveBeenCalled();
        expect(delInvitesSpy).not.toHaveBeenCalled();
        expect(delGrpSpy).not.toHaveBeenCalled();
    });

    test('deletes messages, invites, and group and returns all memberIds', async () => {
        const ownerOid = new mongoose.Types.ObjectId(INVITER_ID);
        const memberOid = new mongoose.Types.ObjectId(INVITEE_ID);
        track(
            spyOn(GroupModel, 'findById').mockResolvedValue({
                _id: new mongoose.Types.ObjectId(GROUP_ID),
                owner_id: ownerOid,
                members: [ownerOid, memberOid]
            } as any)
        );
        const delMsgsSpy = track(spyOn(GroupMessageModel, 'deleteMany').mockResolvedValue({ deletedCount: 3 } as any));
        const delInvitesSpy = track(spyOn(GroupInviteModel, 'deleteMany').mockResolvedValue({ deletedCount: 2 } as any));
        const delGrpSpy = track(spyOn(GroupModel, 'deleteOne').mockResolvedValue({ deletedCount: 1 } as any));

        const result = await GroupsService.deleteGroup(GROUP_ID, INVITER_ID);
        expect(delMsgsSpy).toHaveBeenCalledWith({ group_id: GROUP_ID });
        expect(delInvitesSpy).toHaveBeenCalledWith({ group_id: GROUP_ID });
        expect(delGrpSpy).toHaveBeenCalledWith({ _id: GROUP_ID });
        expect(result).toEqual({
            groupId: GROUP_ID,
            memberIds: [INVITER_ID, INVITEE_ID]
        });
    });
});
