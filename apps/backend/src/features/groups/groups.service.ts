import { randomBytes } from 'node:crypto';
import { GroupModel, type IGroup } from '@vext/database';
import { GroupMessageModel, type IGroupMessage } from '@vext/database';
import { MessageModel } from '@vext/database';
import GroupInviteModel from './groupInvite.model';
import { UserModel } from '@vext/database';
import mongoose from 'mongoose';
import { FriendModel } from '@vext/database';
import { computePresence, type PresenceStatus } from '../presence/presence.service';
import { CHAT_CAPTION_MAX_LENGTH, MAX_VOICE_DURATION_MS } from '../chat/chat.service';
import { isStickerId } from '../chat/chat.stickers';

export const GROUP_INVITE_TOKEN_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const GROUP_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function buildGroupInviteUrl(token: string): string {
    const base = (
        process.env.VEXT_PUBLIC_URL ||
        process.env.PUBLIC_URL ||
        process.env.BACKEND_URL ||
        'https://hoopslive.ch/vext'
    ).replace(/\/+$/, '');
    return `${base}/#/groups/invite/${token}`;
}

export class GroupInviteError extends Error {
    status: number;
    constructor(status: number, message: string) {
        super(message);
        this.status = status;
    }
}

const MEMBER_FIELDS = { username: 1, profile_pic: 1, socket_id: 1, is_bot: 1, presence: 1, appear_offline: 1 };

function groupMediaFields(msg: any) {
    return {
        image_url: msg.image_url ?? null,
        audio_url: msg.audio_url ?? null,
        audio_duration_ms: msg.audio_duration_ms ?? null,
        sticker_id: msg.sticker_id ?? null
    };
}

export interface GroupMemberDto {
    id: string;
    username: string;
    profile_pic?: string;
    status: PresenceStatus;
    current_game: string | null;
    is_online: boolean;
}

function toMemberDto(member: any): GroupMemberDto | null {
    if (!member?._id) return null;
    const presence = computePresence(member);
    return {
        id: member._id.toString(),
        username: member.username || 'Unknown',
        profile_pic: member.profile_pic,
        status: presence.status,
        current_game: presence.current_game || null,
        is_online: presence.status !== 'offline'
    };
}

function toGroupDto(group: any) {
    return {
        id: group._id.toString(),
        name: group.name,
        description: group.description,
        owner_id: group.owner_id.toString(),
        members: (group.members as any[])
            .map(toMemberDto)
            .filter((m): m is GroupMemberDto => m !== null),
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
            .populate('members', MEMBER_FIELDS)
            .sort({ updated_at: -1 })
            .lean();

        return groups.map(toGroupDto);
    }

    /**
     * Get group details
     */
    static async getGroup(groupId: string, userId: string): Promise<any> {
        const group = await GroupModel.findById(groupId)
            .populate('members', MEMBER_FIELDS)
            .lean();

        if (!group) {
            throw new Error('Group not found');
        }

        const dto = toGroupDto(group);
        if (!dto.members.some(m => m.id === userId)) {
            throw new Error('You are not a member of this group');
        }

        return dto;
    }

    /**
     * Invite a member to the group by creating a pending invite link and sending it via DM
     * Requirement: invitee must be friends with at least one existing member
     */
    static async inviteMember(groupId: string, inviterId: string, inviteeId: string): Promise<any> {
        if (!mongoose.Types.ObjectId.isValid(groupId)) {
            throw new Error('Group not found');
        }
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

        const inviteeExists = await UserModel.findById(inviteeId).select('_id').lean();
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

        const now = new Date();
        const expiresAt = new Date(now.getTime() + GROUP_INVITE_TTL_MS);
        let invite = await GroupInviteModel.findOne({
            group_id: group._id,
            invitee_id: inviteeId,
            status: 'pending',
            expires_at: { $gt: now }
        });

        if (invite) {
            invite.inviter_id = new mongoose.Types.ObjectId(inviterId);
            invite.expires_at = expiresAt;
            await invite.save();
        } else {
            invite = await GroupInviteModel.create({
                token: randomBytes(18).toString('base64url'),
                group_id: group._id,
                inviter_id: new mongoose.Types.ObjectId(inviterId),
                invitee_id: new mongoose.Types.ObjectId(inviteeId),
                status: 'pending',
                expires_at: expiresAt
            });
        }

        const url = buildGroupInviteUrl(invite.token);
        const dmContent = `Invitation à rejoindre le groupe « ${group.name} » : ${url}`;
        const dm = await MessageModel.create({
            from_user: inviterId,
            to_user: inviteeId,
            content: dmContent
        });

        const groupDto = await GroupsService.getGroup(groupId, inviterId);
        return {
            invite: {
                token: invite.token,
                url,
                groupId: group._id.toString(),
                groupName: group.name,
                inviterId,
                inviteeId,
                status: 'pending' as const,
                expiresAt: invite.expires_at.toISOString()
            },
            dmMessage: {
                id: dm._id.toString(),
                content: dm.content,
                image_url: null,
                audio_url: null,
                audio_duration_ms: null,
                sticker_id: null,
                created_at: dm.created_at
            },
            group: groupDto
        };
    }

    /**
     * Get group invitation preview details by token
     */
    static async getInvite(token: string, userId: string): Promise<any> {
        if (!GROUP_INVITE_TOKEN_RE.test(token)) {
            throw new GroupInviteError(404, 'Invitation introuvable');
        }

        const invite = await GroupInviteModel.findOne({ token })
            .populate('group_id', 'name description members owner_id icon_url')
            .populate('inviter_id', 'username profile_pic')
            .lean();

        if (!invite) {
            throw new GroupInviteError(404, 'Invitation introuvable');
        }

        const inviteeId = String((invite.invitee_id as any)?._id || invite.invitee_id);
        const inviterDoc =
            invite.inviter_id && typeof invite.inviter_id === 'object' && '_id' in invite.inviter_id
                ? (invite.inviter_id as any)
                : null;
        const inviterId = inviterDoc ? inviterDoc._id.toString() : String(invite.inviter_id);

        if (userId !== inviteeId && userId !== inviterId) {
            throw new GroupInviteError(403, 'Accès refusé à cette invitation');
        }

        const groupDoc =
            invite.group_id && typeof invite.group_id === 'object' && '_id' in invite.group_id
                ? (invite.group_id as any)
                : null;

        let status: 'pending' | 'accepted' | 'declined' | 'expired' | 'deleted' = invite.status;
        if (!groupDoc) {
            status = 'deleted';
        } else if (status === 'pending' && new Date(invite.expires_at).getTime() <= Date.now()) {
            status = 'expired';
        } else if (
            status === 'pending' &&
            Array.isArray(groupDoc.members) &&
            groupDoc.members.some((m: any) => String(m?._id || m) === inviteeId)
        ) {
            status = 'accepted';
        }

        return {
            token: invite.token,
            status,
            canRespond: status === 'pending' && userId === inviteeId,
            isInviter: userId === inviterId,
            group: groupDoc
                ? {
                      id: groupDoc._id.toString(),
                      name: groupDoc.name,
                      description: groupDoc.description,
                      memberCount: Array.isArray(groupDoc.members) ? groupDoc.members.length : 0,
                      icon_url: groupDoc.icon_url ?? null
                  }
                : null,
            inviter: {
                id: inviterId,
                username: inviterDoc?.username || 'VEXT',
                profile_pic: inviterDoc?.profile_pic ?? null
            },
            expiresAt: new Date(invite.expires_at).toISOString()
        };
    }

    /**
     * Accept a pending group invitation
     */
    static async acceptInvite(token: string, userId: string): Promise<{
        group: any;
        inviterId: string;
        token: string;
        status: 'accepted';
    }> {
        if (!GROUP_INVITE_TOKEN_RE.test(token)) {
            throw new GroupInviteError(404, 'Invitation introuvable');
        }

        const invite = await GroupInviteModel.findOne({ token });
        if (!invite) {
            throw new GroupInviteError(404, 'Invitation introuvable');
        }

        if (invite.invitee_id.toString() !== userId) {
            throw new GroupInviteError(403, 'Cette invitation ne vous est pas destinée');
        }

        if (invite.status === 'declined') {
            throw new GroupInviteError(400, 'Cette invitation a déjà été refusée');
        }

        if (invite.status === 'expired' || new Date(invite.expires_at).getTime() <= Date.now()) {
            if (invite.status === 'pending') {
                invite.status = 'expired';
                await invite.save();
            }
            throw new GroupInviteError(410, 'Cette invitation a expiré');
        }

        const group = await GroupModel.findById(invite.group_id);
        if (!group) {
            throw new GroupInviteError(404, "Ce groupe n'existe plus");
        }

        const isAlreadyMember = group.members.some(m => m.toString() === userId);
        if (!isAlreadyMember) {
            group.members.push(new mongoose.Types.ObjectId(userId));
            await group.save();
        }

        if (invite.status !== 'accepted') {
            invite.status = 'accepted';
            invite.responded_at = new Date();
            await invite.save();
        }

        return {
            group: await GroupsService.getGroup(group._id.toString(), userId),
            inviterId: invite.inviter_id.toString(),
            token: invite.token,
            status: 'accepted'
        };
    }

    /**
     * Decline a pending group invitation
     */
    static async declineInvite(token: string, userId: string): Promise<{
        token: string;
        status: 'declined';
        groupId: string;
    }> {
        if (!GROUP_INVITE_TOKEN_RE.test(token)) {
            throw new GroupInviteError(404, 'Invitation introuvable');
        }

        const invite = await GroupInviteModel.findOne({ token });
        if (!invite) {
            throw new GroupInviteError(404, 'Invitation introuvable');
        }

        if (invite.invitee_id.toString() !== userId) {
            throw new GroupInviteError(403, 'Cette invitation ne vous est pas destinée');
        }

        if (invite.status === 'accepted') {
            throw new GroupInviteError(400, 'Cette invitation a déjà été acceptée');
        }

        if (invite.status === 'expired' || new Date(invite.expires_at).getTime() <= Date.now()) {
            if (invite.status === 'pending') {
                invite.status = 'expired';
                await invite.save();
            }
            throw new GroupInviteError(410, 'Cette invitation a expiré');
        }

        if (invite.status === 'pending') {
            invite.status = 'declined';
            invite.responded_at = new Date();
            await invite.save();
        }

        return {
            token: invite.token,
            status: 'declined',
            groupId: invite.group_id.toString()
        };
    }

    /**
     * Leave a group
     */
    static async leaveGroup(groupId: string, userId: string): Promise<{
        groupId: string;
        remainingMemberIds: string[];
        group: any;
    }> {
        if (!mongoose.Types.ObjectId.isValid(groupId)) {
            throw new Error('Group not found');
        }

        const group = await GroupModel.findById(groupId);

        if (!group) {
            throw new Error('Group not found');
        }

        const isMember = group.members.some(m => m.toString() === userId);
        if (!isMember) {
            throw new Error('You are not a member of this group');
        }

        // Cannot leave if owner (must transfer ownership or delete group)
        if (group.owner_id.toString() === userId) {
            throw new Error('Owner cannot leave the group. Transfer ownership or delete the group.');
        }

        // Remove member
        group.members = group.members.filter(m => m.toString() !== userId);
        await group.save();

        const remainingMemberIds = group.members.map(m => m.toString());
        const populated = await GroupModel.findById(groupId)
            .populate('members', MEMBER_FIELDS)
            .lean();

        return {
            groupId,
            remainingMemberIds,
            group: populated ? toGroupDto(populated) : null
        };
    }

    /**
     * Delete a group (owner only)
     */
    static async deleteGroup(groupId: string, userId: string): Promise<{
        groupId: string;
        memberIds: string[];
    }> {
        if (!mongoose.Types.ObjectId.isValid(groupId)) {
            throw new Error('Group not found');
        }

        const group = await GroupModel.findById(groupId);

        if (!group) {
            throw new Error('Group not found');
        }

        if (group.owner_id.toString() !== userId) {
            throw new Error('Only the owner can delete the group');
        }

        const memberIds = Array.from(new Set([...group.members.map(m => m.toString()), userId]));

        // Delete all messages and invitations
        await GroupMessageModel.deleteMany({ group_id: groupId });
        await GroupInviteModel.deleteMany({ group_id: groupId });

        // Delete group
        await GroupModel.deleteOne({ _id: groupId });

        return { groupId, memberIds };
    }

    static async assertMember(groupId: string, userId: string): Promise<IGroup> {
        if (!mongoose.Types.ObjectId.isValid(groupId)) {
            throw new Error('Group not found');
        }

        const group = await GroupModel.findById(groupId);
        if (!group) {
            throw new Error('Group not found');
        }

        const isMember = group.members.some(m => m.toString() === userId);
        if (!isMember) {
            throw new Error('You are not a member of this group');
        }

        return group;
    }

    /**
     * Get message history
     */
    static async getMessages(groupId: string, userId: string, limit = 50): Promise<any[]> {
        await GroupsService.assertMember(groupId, userId);

        const messages = await GroupMessageModel.find({ group_id: groupId })
            .sort({ created_at: -1 })
            .limit(limit)
            .populate('user_id', 'username profile_pic')
            .lean();

        return messages.reverse().map(msg => ({
            id: msg._id.toString(),
            group_id: msg.group_id.toString(),
            user: msg.user_id,
            content: msg.content || '',
            ...groupMediaFields(msg),
            created_at: msg.created_at
        }));
    }

    /**
     * Send a message (used by WebSocket handler)
     */
    static async sendMessage(groupId: string, userId: string, content: string): Promise<IGroupMessage> {
        await GroupsService.assertMember(groupId, userId);

        const message = await GroupMessageModel.create({
            group_id: groupId,
            user_id: userId,
            content
        });

        return message;
    }

    /**
     * Saves a group message carrying an already stored image, with an optional caption.
     * The image URL is always produced by the server, never taken from the client.
     */
    static async sendImageMessage(groupId: string, userId: string, imageUrl: string, caption = ''): Promise<IGroupMessage> {
        const content = caption.trim();
        if (content.length > CHAT_CAPTION_MAX_LENGTH) {
            throw new Error(`La légende ne peut pas dépasser ${CHAT_CAPTION_MAX_LENGTH} caractères`);
        }
        await GroupsService.assertMember(groupId, userId);

        return await GroupMessageModel.create({
            group_id: groupId,
            user_id: userId,
            content,
            image_url: imageUrl
        });
    }

    /** Saves a group voice note already validated and stored by the route. */
    static async sendVoiceMessage(groupId: string, userId: string, audioUrl: string, durationMs: number): Promise<IGroupMessage> {
        if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > MAX_VOICE_DURATION_MS) {
            throw new Error('Durée du message vocal invalide');
        }
        await GroupsService.assertMember(groupId, userId);

        return await GroupMessageModel.create({
            group_id: groupId,
            user_id: userId,
            content: '',
            audio_url: audioUrl,
            audio_duration_ms: durationMs
        });
    }

    /** Saves a group sticker from the built-in pack. */
    static async sendStickerMessage(groupId: string, userId: string, stickerId: string): Promise<IGroupMessage> {
        if (!isStickerId(stickerId)) {
            throw new Error('Sticker inconnu');
        }
        await GroupsService.assertMember(groupId, userId);

        return await GroupMessageModel.create({
            group_id: groupId,
            user_id: userId,
            content: '',
            sticker_id: stickerId
        });
    }
}
