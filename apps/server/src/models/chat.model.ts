import mongoose, { Schema } from 'mongoose';

const messageSchema = new Schema(
    {
        from_user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        to_user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        content: { type: String, default: '' },
        image_url: { type: String, default: null },
        audio_url: { type: String, default: null },
        audio_duration_ms: { type: Number, default: null },
        sticker_id: { type: String, default: null },
        read_at: { type: Date, default: null },
    },
    { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } }
);

const ChatModel = mongoose.models.Message || mongoose.model('Message', messageSchema);
export default ChatModel;
