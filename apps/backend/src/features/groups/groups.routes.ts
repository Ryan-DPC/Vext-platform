import { Elysia, t } from 'elysia';
import { authPlugin } from '../../utils/auth';
import { GroupsService } from './groups.service';
import { relayToUsers } from '../../services/wsRelay';
import { notifyUser } from '../notifications/notifications.service';
import { sendPushToUsers } from '@vext/database';
import { CHAT_CAPTION_MAX_LENGTH, MAX_VOICE_DURATION_MS, messagePreview } from '../chat/chat.service';
import { STICKER_IDS } from '../chat/chat.stickers';
import { deleteStoredMediaFile, detectImageExt, storeMediaFile } from '../../utils/media';
import { detectAudioExt } from '../../utils/audio';
import { allowShared } from '../../utils/rateLimit';
import {
    BoundedString,
    LIMITS,
    LimitQuery,
    OBJECT_ID_PATTERN,
    ObjectIdString,
    OptionalHttpUrl
} from '../../utils/validation';
import { logger } from '../../utils/logger';

export const MAX_GROUP_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_GROUP_AUDIO_BYTES = 3 * 1024 * 1024;
const GROUP_IMAGE_FOLDER = 'chat';
const GROUP_AUDIO_FOLDER = 'chat-audio';
const MEDIA_RATE_WINDOW_MS = 10 * 60 * 1000;
const IMAGE_RATE_MAX = 20;
const VOICE_RATE_MAX = 30;
const STICKER_RATE_MAX = 60;
const OBJECT_ID_RE = new RegExp(OBJECT_ID_PATTERN);

type RouteSet = { status?: number | string };
type Failure = { error: { status: number; message: string } };
type FormDataLike = Awaited<ReturnType<Request['formData']>>;
const fail = (status: number, message: string): Failure => ({ error: { status, message } });

function respond<T>(set: RouteSet, result: T | Failure) {
    if (result && typeof result === 'object' && 'error' in (result as any)) {
        const { status, message } = (result as Failure).error;
        set.status = status;
        return { message };
    }
    return result as T;
}

/**
 * Tells the invitee a group invitation is waiting: a bell notification on every client
 * and a push on mobile. Fire-and-forget so a delivery failure never fails the invite.
 */
export function notifyGroupInvitee(
    inviteeId: string,
    invite: { token: string; groupId: string; groupName: string },
    inviter: { id: string; username: string }
): void {
    void notifyUser(inviteeId, {
        title: 'Invitation de groupe',
        message: `${inviter.username} vous invite à rejoindre le groupe « ${invite.groupName} ».`,
        type: 'invite',
        actionUrl: `/groups/invite/${encodeURIComponent(invite.token)}`
    });
    void sendPushToUsers([inviteeId], {
        kind: 'group-invite',
        groupId: invite.groupId,
        groupName: invite.groupName,
        fromUserId: inviter.id,
        fromUsername: inviter.username
    });
}

async function readMultipart(request: Request, rateKey: string, rateMax: number): Promise<FormDataLike | Failure> {
    if (!(request.headers.get('content-type') || '').includes('multipart/form-data')) {
        return fail(415, 'multipart/form-data attendu.');
    }
    if (!(await allowShared(rateKey, rateMax, MEDIA_RATE_WINDOW_MS))) {
        return fail(429, 'Trop de messages envoyés, réessayez dans quelques minutes.');
    }
    try {
        return await request.formData();
    } catch {
        return fail(400, 'Formulaire invalide.');
    }
}

function deliverGroupMessage(groupId: string, user: any, message: any, group: any) {
    const userId = String(user?.id);
    const username = String(user?.username || '');
    const members = Array.isArray(group?.members) ? group.members : [];
    const senderMember = members.find((m: any) => String(m?.id || m?._id || m) === userId);
    const memberIds: string[] = members
        .map((m: any) => String(m?.id || m?._id || m))
        .filter(Boolean);

    const payload = {
        id: String(message._id),
        group_id: groupId,
        user: {
            id: userId,
            username: senderMember?.username || username,
            profile_pic: senderMember?.profile_pic
        },
        content: message.content || '',
        image_url: message.image_url ?? null,
        audio_url: message.audio_url ?? null,
        audio_duration_ms: message.audio_duration_ms ?? null,
        sticker_id: message.sticker_id ?? null,
        created_at: (message.created_at ? new Date(message.created_at) : new Date()).toISOString()
    };

    // Members get the same live event as for a WebSocket message (sender included, to confirm it).
    void relayToUsers(memberIds.length ? memberIds : [userId], 'group:message-received', payload);
    void sendPushToUsers(memberIds.filter((id) => id !== userId), {
        kind: 'group',
        groupId,
        groupName: String(group?.name || ''),
        fromUsername: payload.user.username,
        content: messagePreview(payload)
    });

    return payload;
}

const groupParams = t.Object({ groupId: ObjectIdString() });
// The service checks the token format and answers 404, which clients show as an unknown invitation.
const inviteParams = t.Object({ token: BoundedString(LIMITS.token) });

export const groupsRoutes = new Elysia({ prefix: '/api/groups' })
    .use(authPlugin)
    .guard({
        beforeHandle: ({ user, set }: any) => {
            if (!user) {
                set.status = 401;
                return { message: 'Unauthorized' };
            }
        }
    }, (app) => app
        // Create group
        .post('/create', async ({ body, user, set }) => {
            const { name, description, iconUrl } = body;
            try {
                const userId = String((user as any).id);
                const created = await GroupsService.createGroup(userId, name, description, iconUrl);
                const group = await GroupsService.getGroup(created._id.toString(), userId);
                void relayToUsers([userId], 'group:member-joined', {
                    groupId: group.id,
                    memberId: userId,
                    inviterId: userId,
                    group
                });
                return { success: true, group };
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: t.Object({
                name: BoundedString(100),
                description: t.Optional(t.String({ maxLength: 500 })),
                iconUrl: OptionalHttpUrl()
            })
        })

        // Get my groups
        .get('/my-groups', async ({ user }) => {
            return await GroupsService.getMyGroups((user as any).id);
        })

        // Get group invitation preview details
        .get('/invites/:token', async ({ params: { token }, user, set }) => {
            try {
                return await GroupsService.getInvite(token, String((user as any).id));
            } catch (err: any) {
                set.status = typeof err?.status === 'number' ? err.status : 400;
                return { message: err?.message || 'Invitation introuvable' };
            }
        }, { params: inviteParams })

        // Accept group invitation by token
        .post('/invites/:token/accept', async ({ params: { token }, user, set }) => {
            try {
                const userId = String((user as any).id);
                const result = await GroupsService.acceptInvite(token, userId);
                const memberIds = Array.isArray(result.group?.members)
                    ? result.group.members.map((m: any) => String(m.id)).filter(Boolean)
                    : [];
                if (memberIds.length > 0) {
                    void relayToUsers(memberIds, 'group:member-joined', {
                        groupId: result.group.id,
                        memberId: userId,
                        inviterId: result.inviterId,
                        group: result.group
                    });
                }
                return { success: true, status: result.status, group: result.group };
            } catch (err: any) {
                set.status = typeof err?.status === 'number' ? err.status : 400;
                return { message: err?.message || "Impossible d'accepter l'invitation" };
            }
        }, { params: inviteParams })

        // Decline group invitation by token
        .post('/invites/:token/decline', async ({ params: { token }, user, set }) => {
            try {
                const userId = String((user as any).id);
                const result = await GroupsService.declineInvite(token, userId);
                return { success: true, status: result.status };
            } catch (err: any) {
                set.status = typeof err?.status === 'number' ? err.status : 400;
                return { message: err?.message || "Impossible de refuser l'invitation" };
            }
        }, { params: inviteParams })

        // Get group details
        .get('/:groupId', async ({ params: { groupId }, user, set }) => {
            try {
                return await GroupsService.getGroup(groupId, (user as any).id);
            } catch (err: any) {
                set.status = 404;
                return { message: err.message };
            }
        }, { params: groupParams })

        // Invite member (creates a pending invite and delivers the invite link via DM)
        .post('/:groupId/invite', async ({ params: { groupId }, body, user, set }) => {
            const { friendId } = body;
            try {
                const inviterId = String((user as any).id);
                const inviterUsername = String((user as any).username || '');
                const result = await GroupsService.inviteMember(groupId, inviterId, friendId);
                const dmPayload = {
                    ...result.dmMessage,
                    from_user_id: inviterId,
                    to_user_id: friendId,
                    from_username: inviterUsername,
                    created_at: (result.dmMessage.created_at
                        ? new Date(result.dmMessage.created_at)
                        : new Date()
                    ).toISOString(),
                    is_from_me: false
                };
                void relayToUsers([friendId], 'chat:message-received', dmPayload);
                notifyGroupInvitee(friendId, result.invite, { id: inviterId, username: inviterUsername });
                return {
                    success: true,
                    invited: true,
                    message: 'Invitation sent successfully',
                    invite: result.invite,
                    group: result.group
                };
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            params: groupParams,
            body: t.Object({ friendId: ObjectIdString() })
        })

        // Leave group
        .post('/:groupId/leave', async ({ params: { groupId }, user, set }) => {
            try {
                const userId = String((user as any).id);
                const result = await GroupsService.leaveGroup(groupId, userId);
                const recipients = Array.from(new Set([...result.remainingMemberIds, userId]));
                void relayToUsers(recipients, 'group:member-left', {
                    groupId,
                    userId,
                    group: result.group
                });
                return { success: true, message: 'Left group successfully' };
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, { params: groupParams })

        // Delete group
        .delete('/:groupId', async ({ params: { groupId }, user, set }) => {
            try {
                const userId = String((user as any).id);
                const result = await GroupsService.deleteGroup(groupId, userId);
                void relayToUsers(result.memberIds, 'group:deleted', {
                    groupId,
                    deletedBy: userId
                });
                return { success: true, message: 'Group deleted successfully' };
            } catch (err: any) {
                set.status = 403;
                return { message: err.message };
            }
        }, { params: groupParams })

        // Send a message over HTTP (fallback when the WebSocket is unavailable)
        .post('/:groupId/messages', async ({ params: { groupId }, body, user, set }) => {
            const userId = String((user as any).id);
            const content = body.content.trim();
            if (!content) {
                set.status = 400;
                return { message: 'Message vide.' };
            }
            try {
                const message: any = await GroupsService.sendMessage(groupId, userId, content);
                const group: any = await GroupsService.getGroup(groupId, userId).catch(() => null);
                return deliverGroupMessage(groupId, user, message, group);
            } catch (err: any) {
                set.status = 403;
                return { message: err.message };
            }
        }, {
            params: groupParams,
            body: t.Object({ content: t.String({ minLength: 1, maxLength: 2000 }) })
        })

        // Send an image in a group (multipart: `image`, optional `caption`)
        .post('/:groupId/messages/image', async ({ params: { groupId }, request, user, set }) => {
            const userId = String((user as any).id);
            if (!OBJECT_ID_RE.test(groupId)) return respond(set, fail(400, 'Groupe invalide.'));

            const form = await readMultipart(request, `group-image:${userId}`, IMAGE_RATE_MAX);
            if ('error' in form) return respond(set, form);

            const caption = form.get('caption') ?? '';
            const file = form.get('image');

            if (typeof caption !== 'string' || caption.length > CHAT_CAPTION_MAX_LENGTH) {
                return respond(set, fail(400, `Légende invalide (${CHAT_CAPTION_MAX_LENGTH} caractères maximum).`));
            }
            if (!(file instanceof File)) return respond(set, fail(400, 'Image manquante.'));
            if (file.size > MAX_GROUP_IMAGE_BYTES) return respond(set, fail(413, 'Image trop lourde (5 Mo maximum).'));

            const bytes = new Uint8Array(await file.arrayBuffer());
            const ext = detectImageExt(bytes);
            if (!ext) return respond(set, fail(400, 'Format non supporté (PNG, JPEG, GIF ou WebP).'));

            let group: any;
            try {
                group = await GroupsService.getGroup(groupId, userId);
            } catch (err: any) {
                return respond(set, fail(403, err?.message || 'Accès refusé.'));
            }

            let url: string;
            try {
                url = await storeMediaFile(GROUP_IMAGE_FOLDER, bytes, ext);
            } catch (err: any) {
                logger.error(`[groups] image storage failed: ${err?.message || err}`);
                return respond(set, fail(500, "Impossible d'enregistrer le fichier."));
            }

            try {
                const message = await GroupsService.sendImageMessage(groupId, userId, url, caption);
                return deliverGroupMessage(groupId, user, message, group);
            } catch (err: any) {
                deleteStoredMediaFile(GROUP_IMAGE_FOLDER, url);
                return respond(set, fail(400, err?.message || "Impossible d'envoyer l'image."));
            }
        })

        // Send a voice note in a group (multipart: `audio`, `durationMs`)
        .post('/:groupId/messages/voice', async ({ params: { groupId }, request, user, set }) => {
            const userId = String((user as any).id);
            if (!OBJECT_ID_RE.test(groupId)) return respond(set, fail(400, 'Groupe invalide.'));

            const form = await readMultipart(request, `group-voice:${userId}`, VOICE_RATE_MAX);
            if ('error' in form) return respond(set, form);

            const durationRaw = form.get('durationMs');
            const file = form.get('audio');
            const durationMs = typeof durationRaw === 'string' && /^\d{1,7}$/.test(durationRaw) ? Number(durationRaw) : NaN;

            if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > MAX_VOICE_DURATION_MS) {
                return respond(set, fail(400, 'Durée invalide (2 minutes maximum).'));
            }
            if (!(file instanceof File)) return respond(set, fail(400, 'Audio manquant.'));
            if (file.size > MAX_GROUP_AUDIO_BYTES) return respond(set, fail(413, 'Message vocal trop lourd (3 Mo maximum).'));

            const bytes = new Uint8Array(await file.arrayBuffer());
            const ext = detectAudioExt(bytes);
            if (!ext) return respond(set, fail(400, 'Format audio non supporté.'));

            let group: any;
            try {
                group = await GroupsService.getGroup(groupId, userId);
            } catch (err: any) {
                return respond(set, fail(403, err?.message || 'Accès refusé.'));
            }

            let url: string;
            try {
                url = await storeMediaFile(GROUP_AUDIO_FOLDER, bytes, ext);
            } catch (err: any) {
                logger.error(`[groups] audio storage failed: ${err?.message || err}`);
                return respond(set, fail(500, "Impossible d'enregistrer le fichier."));
            }

            try {
                const message = await GroupsService.sendVoiceMessage(groupId, userId, url, durationMs);
                return deliverGroupMessage(groupId, user, message, group);
            } catch (err: any) {
                deleteStoredMediaFile(GROUP_AUDIO_FOLDER, url);
                return respond(set, fail(400, err?.message || "Impossible d'envoyer le message vocal."));
            }
        })

        // Send a sticker from the built-in pack in a group
        .post('/:groupId/messages/sticker', async ({ params: { groupId }, body, user, set }) => {
            const userId = String((user as any).id);
            if (!OBJECT_ID_RE.test(groupId)) return respond(set, fail(400, 'Groupe invalide.'));
            if (!(await allowShared(`group-sticker:${userId}`, STICKER_RATE_MAX, MEDIA_RATE_WINDOW_MS))) {
                return respond(set, fail(429, 'Trop de messages envoyés, réessayez dans quelques minutes.'));
            }

            let group: any;
            try {
                group = await GroupsService.getGroup(groupId, userId);
            } catch (err: any) {
                return respond(set, fail(403, err?.message || 'Accès refusé.'));
            }

            try {
                const message = await GroupsService.sendStickerMessage(groupId, userId, body.stickerId);
                return deliverGroupMessage(groupId, user, message, group);
            } catch (err: any) {
                return respond(set, fail(400, err?.message || "Impossible d'envoyer le sticker."));
            }
        }, {
            body: t.Object({
                stickerId: t.Union(STICKER_IDS.map((id) => t.Literal(id)))
            })
        })

        // Get messages
        .get('/:groupId/messages', async ({ params: { groupId }, query, user, set }) => {
            try {
                return await GroupsService.getMessages(groupId, (user as any).id, query.limit);
            } catch (err: any) {
                set.status = 403;
                return { message: err.message };
            }
        }, {
            params: groupParams,
            query: t.Object({ limit: LimitQuery(100) })
        })
    );
