import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from 'bun:test';
import mongoose from 'mongoose';
import { UserModel } from '@vext/database';
import { FriendModel } from '../friends/friends.model';
import GroupModel from './group.model';
import GroupMessageModel from './groupMessage.model';

const SECRET = 'test-secret-'.padEnd(40, 'x');
const GROUP_ID = '507f1f77bcf86cd799439001';
const INVITER_ID = '507f1f77bcf86cd799439011';
const INVITEE_ID = '507f1f77bcf86cd799439022';

let GroupsService: typeof import('./groups.service').GroupsService;

beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    ({ GroupsService } = await import('./groups.service'));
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

    test('adds member, saves group, and returns populated GroupMemberDto[]', async () => {
        const inviterOid = new mongoose.Types.ObjectId(INVITER_ID);
        let saved = false;
        const groupDoc = {
            _id: new mongoose.Types.ObjectId(GROUP_ID),
            name: 'Squad',
            description: 'Team chat',
            owner_id: inviterOid,
            members: [inviterOid],
            created_at: new Date('2026-12-15T10:00:00Z'),
            updated_at: new Date('2026-12-15T10:05:00Z'),
            save: mock(async () => {
                saved = true;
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
                },
                {
                    _id: new mongoose.Types.ObjectId(INVITEE_ID),
                    username: 'Bob#0002',
                    profile_pic: '/public/avatars/b.png',
                    socket_id: null,
                    is_bot: false,
                    presence: null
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

        const result = await GroupsService.inviteMember(GROUP_ID, INVITER_ID, INVITEE_ID);

        expect(saved).toBe(true);
        expect(groupDoc.members.map((m) => m.toString())).toEqual([INVITER_ID, INVITEE_ID]);
        expect(result.id).toBe(GROUP_ID);
        expect(result.members).toEqual([
            {
                id: INVITER_ID,
                username: 'Alice#0001',
                profile_pic: '/public/avatars/a.png',
                status: 'online',
                current_game: null,
                is_online: true
            },
            {
                id: INVITEE_ID,
                username: 'Bob#0002',
                profile_pic: '/public/avatars/b.png',
                status: 'offline',
                current_game: null,
                is_online: false
            }
        ]);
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

    test('rejects non-owner without deleting messages or group', async () => {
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
        const delGrpSpy = track(spyOn(GroupModel, 'deleteOne'));

        await expect(GroupsService.deleteGroup(GROUP_ID, INVITEE_ID)).rejects.toThrow(
            'Only the owner can delete the group'
        );
        expect(delMsgsSpy).not.toHaveBeenCalled();
        expect(delGrpSpy).not.toHaveBeenCalled();
    });

    test('deletes messages and group and returns all memberIds', async () => {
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
        const delGrpSpy = track(spyOn(GroupModel, 'deleteOne').mockResolvedValue({ deletedCount: 1 } as any));

        const result = await GroupsService.deleteGroup(GROUP_ID, INVITER_ID);
        expect(delMsgsSpy).toHaveBeenCalledWith({ group_id: GROUP_ID });
        expect(delGrpSpy).toHaveBeenCalledWith({ _id: GROUP_ID });
        expect(result).toEqual({
            groupId: GROUP_ID,
            memberIds: [INVITER_ID, INVITEE_ID]
        });
    });
});
