
import mongoose, { Document, Schema, Model } from 'mongoose';

export interface IMessage extends Document {
    from_user: mongoose.Types.ObjectId;
    to_user: mongoose.Types.ObjectId;
    content: string;
    image_url?: string | null;
    read_at?: Date | null;
    created_at: Date;
    updated_at: Date;
}

const messageSchema = new Schema<IMessage>(
    {
        from_user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        to_user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        // Optional when the message carries an image (caption-less photo).
        content: { type: String, default: '' },
        image_url: { type: String, default: null },
        read_at: { type: Date, default: null },
    },
    { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } }
);

// A message must carry text, an image, or both.
messageSchema.pre('validate', function (next) {
    if (!this.content?.trim() && !this.image_url) {
        next(new Error('Message content or image is required'));
        return;
    }
    next();
});

export const MessageModel: Model<IMessage> = mongoose.models.Message || mongoose.model<IMessage>('Message', messageSchema);
export default MessageModel;
