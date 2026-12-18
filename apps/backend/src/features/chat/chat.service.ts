
import { MessageModel } from '@vext/database';
import mongoose from 'mongoose';

import { isStickerId } from './chat.stickers';

/** Previews shown in conversation lists and notifications for messages without text. */
export const IMAGE_MESSAGE_PREVIEW = '📷 Photo';
export const VOICE_MESSAGE_PREVIEW = '🎤 Message vocal';
export const STICKER_MESSAGE_PREVIEW = '✨ Sticker';

export const CHAT_CAPTION_MAX_LENGTH = 1000;
export const MAX_VOICE_DURATION_MS = 2 * 60 * 1000;

/** Text shown for a message in previews: its content, otherwise a label for its media. */
export function messagePreview(msg: { content?: string | null; image_url?: string | null; audio_url?: string | null; sticker_id?: string | null }): string {
    if (msg.content) return msg.content;
    if (msg.image_url) return IMAGE_MESSAGE_PREVIEW;
    if (msg.audio_url) return VOICE_MESSAGE_PREVIEW;
    if (msg.sticker_id) return STICKER_MESSAGE_PREVIEW;
    return '';
}

/** Media fields shared by every message payload sent to clients. */
function mediaFields(r: any) {
    return {
        image_url: r.image_url ?? null,
        audio_url: r.audio_url ?? null,
        audio_duration_ms: r.audio_duration_ms ?? null,
        sticker_id: r.sticker_id ?? null
    };
}

export type SavedMediaMessage = {
    id: string;
    content: string;
    image_url: string | null;
    audio_url: string | null;
    audio_duration_ms: number | null;
    sticker_id: string | null;
    created_at: Date;
};

function toSavedMediaMessage(doc: any): SavedMediaMessage {
    return { id: doc._id.toString(), content: doc.content || '', ...mediaFields(doc), created_at: doc.created_at };
}

export class ChatService {
    static async sendMessage(fromUserId: string, toUserId: string, content: string) {
        if (!content || content.trim().length === 0) {
            throw new Error('Le contenu du message ne peut pas être vide');
        }
        if (content.length > 1000) {
            throw new Error('Le message ne peut pas dépasser 1000 caractères');
        }
        const doc = await MessageModel.create({ from_user: fromUserId, to_user: toUserId, content: content.trim() });
        return { id: doc._id.toString(), content: doc.content };
    }

    /**
     * Saves a message carrying an already stored image, with an optional caption.
     * The image URL is always produced by the server, never taken from the client.
     */
    static async sendImageMessage(fromUserId: string, toUserId: string, imageUrl: string, caption: string = '') {
        const content = caption.trim();
        if (content.length > CHAT_CAPTION_MAX_LENGTH) {
            throw new Error(`La légende ne peut pas dépasser ${CHAT_CAPTION_MAX_LENGTH} caractères`);
        }
        const doc = await MessageModel.create({
            from_user: fromUserId,
            to_user: toUserId,
            content,
            image_url: imageUrl
        });
        return toSavedMediaMessage(doc);
    }

    /** Saves a voice note already validated and stored by the route. */
    static async sendVoiceMessage(fromUserId: string, toUserId: string, audioUrl: string, durationMs: number) {
        if (!Number.isInteger(durationMs) || durationMs < 1 || durationMs > MAX_VOICE_DURATION_MS) {
            throw new Error('Durée du message vocal invalide');
        }
        const doc = await MessageModel.create({
            from_user: fromUserId,
            to_user: toUserId,
            content: '',
            audio_url: audioUrl,
            audio_duration_ms: durationMs
        });
        return toSavedMediaMessage(doc);
    }

    /** Saves a sticker from the built-in pack. */
    static async sendStickerMessage(fromUserId: string, toUserId: string, stickerId: string) {
        if (!isStickerId(stickerId)) {
            throw new Error('Sticker inconnu');
        }
        const doc = await MessageModel.create({
            from_user: fromUserId,
            to_user: toUserId,
            content: '',
            sticker_id: stickerId
        });
        return toSavedMediaMessage(doc);
    }

    static async getInbox(userId: string, limit: number = 50) {
        const rows = await MessageModel.find({ to_user: userId })
            .sort({ created_at: -1 })
            .limit(limit)
            .populate('from_user', { username: 1, profile_picture: 1, profile_pic: 1 })
            .lean();
        return rows.map((r: any) => ({
            id: r._id.toString(),
            from_user_id: r.from_user?._id?.toString(),
            from: r.from_user?.username,
            profile_picture: r.from_user?.profile_picture || r.from_user?.profile_pic || '/assets/images/default-game.png',
            content: r.content,
            ...mediaFields(r),
            created_at: r.created_at,
            read_at: r.read_at
        }));
    }

    static async getConversation(userId: string, otherUserId: string, limit: number = 50) {
        const rows = await MessageModel.find({
            $or: [
                { from_user: userId, to_user: otherUserId },
                { from_user: otherUserId, to_user: userId }
            ]
        })
            .sort({ created_at: -1 })
            .limit(limit)
            .populate('from_user', { username: 1, profile_picture: 1, profile_pic: 1 })
            .populate('to_user', { username: 1, profile_picture: 1, profile_pic: 1 })
            .lean();

        return rows.map((r: any) => ({
            id: r._id.toString(),
            from_user_id: r.from_user?._id?.toString(),
            to_user_id: r.to_user?._id?.toString(),
            from_username: r.from_user?.username,
            to_username: r.to_user?.username,
            content: r.content,
            ...mediaFields(r),
            created_at: r.created_at,
            read_at: r.read_at,
            is_from_me: r.from_user?._id?.toString() === userId.toString()
        })).reverse();
    }

    static async markAsRead(messageId: string, userId: string) {
        const message = await MessageModel.findById(messageId).lean();
        if (!message || message.to_user.toString() !== userId.toString()) {
            throw new Error('Message non trouvé ou non autorisé');
        }
        await MessageModel.updateOne({ _id: messageId }, { $set: { read_at: new Date() } });
    }

    static async getUnreadCount(userId: string) {
        const count = await MessageModel.countDocuments({
            to_user: userId,
            read_at: null
        });
        return count;
    }

    static async getConversationsList(userId: string, limit: number = 20) {
        const userIdObj = new mongoose.Types.ObjectId(userId);
        const messages = await MessageModel.find({
            $or: [
                { from_user: userIdObj },
                { to_user: userIdObj }
            ]
        })
            .sort({ created_at: -1 })
            .populate('from_user', { username: 1, profile_picture: 1, profile_pic: 1 })
            .populate('to_user', { username: 1, profile_picture: 1, profile_pic: 1 })
            .lean();

        const conversationsMap = new Map();
        const userIdStr = userId.toString();

        messages.forEach((msg: any) => {
            const fromUserIdStr = msg.from_user._id.toString();
            const toUserIdStr = msg.to_user._id.toString();
            const otherUserId = fromUserIdStr === userIdStr
                ? toUserIdStr
                : fromUserIdStr;

            if (!conversationsMap.has(otherUserId)) {
                const otherUser = fromUserIdStr === userIdStr ? msg.to_user : msg.from_user;
                conversationsMap.set(otherUserId, {
                    user_id: otherUserId,
                    username: otherUser.username,
                    profile_picture: otherUser.profile_picture || otherUser.profile_pic || '/assets/images/default-game.png',
                    last_message: messagePreview(msg),
                    last_message_date: msg.created_at,
                    unread_count: toUserIdStr === userIdStr && !msg.read_at ? 1 : 0
                });
            } else {
                const conv = conversationsMap.get(otherUserId);
                if (!msg.read_at && toUserIdStr === userIdStr) {
                    conv.unread_count++;
                }
            }
        });

        return Array.from(conversationsMap.values())
            .sort((a, b) => new Date(b.last_message_date).getTime() - new Date(a.last_message_date).getTime())
            .slice(0, limit);
    }
}
