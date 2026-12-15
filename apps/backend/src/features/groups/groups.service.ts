import GroupModel, { IGroup } from './group.model';
import GroupMessageModel, { IGroupMessage } from './groupMessage.model';
import { UserModel } from '@vext/database';
import mongoose from 'mongoose';
import { FriendModel } from '../friends/friends.model';

export interface GroupMemberProfile {
    id: string;
    username: string;
    profile_pic?: string;
}

/**
 * Loads the public profile of every member of the given groups in one query.
 */
async function loadMemberProfiles(groups: { members: any[] }[]): Promise<Map<string, GroupMemberProfile>> {
    const ids = [...new Set(groups.flatMap((group) => group.members.map((m: any) => m.toString())))];
    if (ids.length === 0) return new Map();

    const users = await UserModel.find({ _id: { $in: ids } }, { username: 1, profile_pic: 1 }).lean();
    return new Map(users.map((user: any) => [
        user._id.toString(),
        { id: user._id.toString(), username: user.username, profile_pic: user.profile_pic }
    ]));
}

/**
 * Shapes a group for the API: `members` stays a list of ids for existing clients,
 * `member_profiles` carries what a client needs to display them.
 */
function toGroupDto(group: any, profiles: Map<string, GroupMemberProfile>) {
    const memberIds: string[] = group.members.map((m: any) => m.toString());
    return {
        id: group._id.toString(),
        name: group.name,
        description: group.description,
        owner_id: group.owner_id.toString(),
        members: memberIds,
        member_profiles: memberIds
            .map((memberId) => profiles.get(memberId))
            .filter((profile): profile is GroupMemberProfile => Boolean(profile)),
        icon_url: group.icon_url,
        created_at: group.created_at,
        updated_at: group.updated_at
    };
}

export class GroupsService {
    /**
     * Create a new group
     */
    static async createGroup(userId: string, name: string, description?: string, iconUrl?: string): Promise<IGroup> {
        const group = await GroupModel.create({
            name,
            description,
            owner_id: userId,
            members: [userId], // Owner is automatically a member
            icon_url: iconUrl
        });

        return group;
    }

    /**
     * Get all groups where user is a member
     */
    static async getMyGroups(userId: string): Promise<any[]> {
        const groups = await GroupModel.find({
            members: userId
        })
            .sort({ updated_at: -1 })
            .lean();

        const profiles = await loadMemberProfiles(groups);
        return groups.map((group) => toGroupDto(group, profiles));
    }

    /**
     * Get group details
     */
    static async getGroup(groupId: string, userId: string): Promise<any> {
        const group = await GroupModel.findById(groupId).lean();

        if (!group) {
            throw new Error('Group not found');
        }

        // Verify user is a member
        const isMember = group.members.some((m: any) => m.toString() === userId);
        if (!isMember) {
            throw new Error('You are not a member of this group');
        }

        return toGroupDto(group, await loadMemberProfiles([group]));
    }

    /**
     * Invite a member to the group
     * Requirement: invitee must be friends with at least one existing member
     */
    static async inviteMember(groupId: string, inviterId: string, inviteeId: string): Promise<any> {
        if (!mongoose.Types.ObjectId.isValid(inviteeId)) {
            throw new Error('User not found');
        }

        const group = await GroupModel.findById(groupId);

        if (!group) {
            throw new Error('Group not found');
        }

        // Verify inviter is a member
        const isInviterMember = group.members.some(m => m.toString() === inviterId);
        if (!isInviterMember) {
            throw new Error('You are not a member of this group');
        }

        // Check if user is already a member
        const isAlreadyMember = group.members.some(m => m.toString() === inviteeId);
        if (isAlreadyMember) {
            throw new Error('User is already a member');
        }

        const inviteeExists = await UserModel.exists({ _id: inviteeId });
        if (!inviteeExists) {
            throw new Error('User not found');
        }

        // Friendships live in the friends collection (one accepted row per direction).
        const hasFriendInGroup = await FriendModel.exists({
            user_id: inviteeId,
            friend_id: { $in: group.members },
            status: 'accepted'
        });
        if (!hasFriendInGroup) {
            throw new Error('User must be friends with at least one group member');
        }

        group.members.push(new mongoose.Types.ObjectId(inviteeId));
        await group.save();

        return toGroupDto(group.toObject(), await loadMemberProfiles([group]));
    }

    /**
     * Leave a group
     */
    static async leaveGroup(groupId: string, userId: string): Promise<void> {
        const group = await GroupModel.findById(groupId);

        if (!group) {
            throw new Error('Group not found');
        }

        // Cannot leave if owner (must transfer ownership or delete group)
        if (group.owner_id.toString() === userId) {
            throw new Error('Owner cannot leave the group. Transfer ownership or delete the group.');
        }

        // Remove member
        group.members = group.members.filter(m => m.toString() !== userId);
        await group.save();
    }

    /**
     * Delete a group (owner only)
     */
    static async deleteGroup(groupId: string, userId: string): Promise<void> {
        const group = await GroupModel.findById(groupId);

        if (!group) {
            throw new Error('Group not found');
        }

        if (group.owner_id.toString() !== userId) {
            throw new Error('Only the owner can delete the group');
        }

        // Delete all messages
        await GroupMessageModel.deleteMany({ group_id: groupId });

        // Delete group
        await GroupModel.deleteOne({ _id: groupId });
    }

    /**
     * Get message history
     */
    static async getMessages(groupId: string, userId: string, limit = 50): Promise<any[]> {
        // Verify user is a member
        const group = await GroupModel.findById(groupId);
        if (!group) {
            throw new Error('Group not found');
        }

        const isMember = group.members.some(m => m.toString() === userId);
        if (!isMember) {
            throw new Error('You are not a member of this group');
        }

        const messages = await GroupMessageModel.find({ group_id: groupId })
            .sort({ created_at: -1 })
            .limit(limit)
            .populate('user_id', 'username profile_pic')
            .lean();

        return messages.reverse().map(msg => ({
            id: msg._id.toString(),
            group_id: msg.group_id.toString(),
            user: msg.user_id,
            content: msg.content,
            created_at: msg.created_at
        }));
    }

    /**
     * Send a message (used by WebSocket handler)
     */
    static async sendMessage(groupId: string, userId: string, content: string): Promise<IGroupMessage> {
        // Verify user is a member
        const group = await GroupModel.findById(groupId);
        if (!group) {
            throw new Error('Group not found');
        }

        const isMember = group.members.some(m => m.toString() === userId);
        if (!isMember) {
            throw new Error('You are not a member of this group');
        }

        const message = await GroupMessageModel.create({
            group_id: groupId,
            user_id: userId,
            content
        });

        return message;
    }
}
