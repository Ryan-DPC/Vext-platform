import mongoose, { Document, Schema, Model } from 'mongoose';

export interface IGroupMessage extends Document {
    group_id: mongoose.Types.ObjectId;
    user_id: mongoose.Types.ObjectId;
    content: string;
    image_url?: string | null;
    audio_url?: string | null;
    audio_duration_ms?: number | null;
    sticker_id?: string | null;
    created_at: Date;
}

const groupMessageSchema = new Schema<IGroupMessage>(
    {
        group_id: { type: Schema.Types.ObjectId, ref: 'Group', required: true, index: true },
        user_id: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        // Optional when the message carries media (image, voice note or sticker).
        content: { type: String, default: '', maxlength: 2000 },
        image_url: { type: String, default: null },
        audio_url: { type: String, default: null },
        audio_duration_ms: { type: Number, default: null },
        sticker_id: { type: String, default: null }
    },
    { timestamps: { createdAt: 'created_at', updatedAt: false } }
);

// A message must carry text or at least one media.
groupMessageSchema.pre('validate', function (next) {
    if (!this.content?.trim() && !this.image_url && !this.audio_url && !this.sticker_id) {
        next(new Error('Message content or media is required'));
        return;
    }
    next();
});

// Compound index for efficient message history queries
groupMessageSchema.index({ group_id: 1, created_at: -1 });

export const GroupMessageModel: Model<IGroupMessage> = mongoose.models.GroupMessage || mongoose.model<IGroupMessage>('GroupMessage', groupMessageSchema);
export default GroupMessageModel;
