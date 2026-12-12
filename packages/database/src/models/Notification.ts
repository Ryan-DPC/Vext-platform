import mongoose, { Schema, type Document, type Model } from 'mongoose';

export const NOTIFICATION_TYPES = ['info', 'success', 'warning', 'error', 'invite'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Maximum number of notifications kept per user; older ones are pruned on insert. */
export const MAX_NOTIFICATIONS_PER_USER = 100;

export interface INotification extends Document {
    user_id: mongoose.Types.ObjectId;
    title: string;
    message: string;
    type: NotificationType;
    action_url?: string | null;
    /** Stable key of the source event, so a retried event never creates a duplicate. */
    dedupe_key?: string | null;
    read_at?: Date | null;
    created_at: Date;
}

/** Shape sent to clients over HTTP and WebSocket. */
export interface NotificationDto {
    id: string;
    title: string;
    message: string;
    type: NotificationType;
    read: boolean;
    timestamp: string;
    actionUrl?: string;
}

export interface NotificationInput {
    title: string;
    message: string;
    type?: NotificationType;
    actionUrl?: string;
    dedupeKey?: string;
}

const notificationSchema = new Schema<INotification>(
    {
        user_id: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
        title: { type: String, required: true, maxlength: 120 },
        message: { type: String, required: true, maxlength: 500 },
        type: { type: String, enum: NOTIFICATION_TYPES, default: 'info' },
        action_url: { type: String, default: null, maxlength: 200 },
        dedupe_key: { type: String, default: null },
        read_at: { type: Date, default: null }
    },
    { timestamps: { createdAt: 'created_at', updatedAt: false } }
);

notificationSchema.index({ user_id: 1, created_at: -1 });
notificationSchema.index(
    { user_id: 1, dedupe_key: 1 },
    { unique: true, partialFilterExpression: { dedupe_key: { $type: 'string' } } }
);

export const NotificationModel: Model<INotification> =
    (mongoose.models.Notification as Model<INotification>) ||
    mongoose.model<INotification>('Notification', notificationSchema);

function truncate(text: string, max: number): string {
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
    return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Only in-app relative paths are accepted as action targets. */
function sanitizeActionUrl(url: string | undefined): string | null {
    if (!url) return null;
    return /^\/[A-Za-z0-9\-._~/?=&%]*$/.test(url) && !url.startsWith('//') ? url.slice(0, 200) : null;
}

export function toNotificationDto(doc: any): NotificationDto {
    const dto: NotificationDto = {
        id: String(doc._id),
        title: doc.title,
        message: doc.message,
        type: doc.type,
        read: Boolean(doc.read_at),
        timestamp: new Date(doc.created_at ?? Date.now()).toISOString()
    };
    if (doc.action_url) dto.actionUrl = doc.action_url;
    return dto;
}

export class Notifications {
    /**
     * Persists a notification for a user. Returns null when the user id is invalid
     * or when an event with the same dedupe key was already stored.
     */
    static async create(userId: string, input: NotificationInput): Promise<NotificationDto | null> {
        if (!mongoose.isValidObjectId(userId)) return null;
        try {
            const doc = await NotificationModel.create({
                user_id: new mongoose.Types.ObjectId(userId),
                title: truncate(input.title, 120),
                message: truncate(input.message, 500),
                type: NOTIFICATION_TYPES.includes(input.type as NotificationType) ? input.type : 'info',
                action_url: sanitizeActionUrl(input.actionUrl),
                dedupe_key: input.dedupeKey ?? null
            });
            void Notifications.prune(userId);
            return toNotificationDto(doc);
        } catch (err: any) {
            if (err?.code === 11000) return null;
            throw err;
        }
    }

    static async list(userId: string, limit = 50): Promise<NotificationDto[]> {
        if (!mongoose.isValidObjectId(userId)) return [];
        const docs = await NotificationModel.find({ user_id: userId })
            .sort({ created_at: -1 })
            .limit(Math.min(Math.max(limit, 1), MAX_NOTIFICATIONS_PER_USER))
            .lean();
        return docs.map(toNotificationDto);
    }

    static async markRead(userId: string, notificationId: string): Promise<boolean> {
        if (!mongoose.isValidObjectId(userId) || !mongoose.isValidObjectId(notificationId)) return false;
        const res = await NotificationModel.updateOne(
            { _id: notificationId, user_id: userId, read_at: null },
            { $set: { read_at: new Date() } }
        );
        return res.modifiedCount > 0;
    }

    static async markAllRead(userId: string): Promise<number> {
        if (!mongoose.isValidObjectId(userId)) return 0;
        const res = await NotificationModel.updateMany({ user_id: userId, read_at: null }, { $set: { read_at: new Date() } });
        return res.modifiedCount;
    }

    static async remove(userId: string, notificationId: string): Promise<boolean> {
        if (!mongoose.isValidObjectId(userId) || !mongoose.isValidObjectId(notificationId)) return false;
        const res = await NotificationModel.deleteOne({ _id: notificationId, user_id: userId });
        return res.deletedCount > 0;
    }

    static async removeAll(userId: string): Promise<number> {
        if (!mongoose.isValidObjectId(userId)) return 0;
        const res = await NotificationModel.deleteMany({ user_id: userId });
        return res.deletedCount;
    }

    /** Keeps only the most recent MAX_NOTIFICATIONS_PER_USER notifications of a user. */
    static async prune(userId: string): Promise<void> {
        try {
            const stale = await NotificationModel.find({ user_id: userId }, { _id: 1 })
                .sort({ created_at: -1 })
                .skip(MAX_NOTIFICATIONS_PER_USER)
                .lean();
            if (stale.length) await NotificationModel.deleteMany({ _id: { $in: stale.map((d) => d._id) } });
        } catch {
            // Pruning is best effort and never blocks the event that triggered it.
        }
    }
}
