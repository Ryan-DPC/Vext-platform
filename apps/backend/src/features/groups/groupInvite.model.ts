import mongoose, { Document, Schema, Model } from 'mongoose';

export type GroupInviteStatus = 'pending' | 'accepted' | 'declined' | 'expired';

export interface IGroupInvite extends Document {
    token: string;
    group_id: mongoose.Types.ObjectId;
    inviter_id: mongoose.Types.ObjectId;
    invitee_id: mongoose.Types.ObjectId;
    status: GroupInviteStatus;
    expires_at: Date;
    responded_at?: Date | null;
    created_at: Date;
    updated_at: Date;
}

const groupInviteSchema = new Schema<IGroupInvite>(
    {
        token: { type: String, required: true, unique: true, index: true },
        group_id: { type: Schema.Types.ObjectId, ref: 'Group', required: true, index: true },
        inviter_id: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        invitee_id: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
        status: {
            type: String,
            enum: ['pending', 'accepted', 'declined', 'expired'],
            default: 'pending'
        },
        expires_at: { type: Date, required: true },
        responded_at: { type: Date, default: null }
    },
    { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } }
);

groupInviteSchema.index({ group_id: 1, invitee_id: 1, status: 1 });

export const GroupInviteModel: Model<IGroupInvite> =
    mongoose.models.GroupInvite || mongoose.model<IGroupInvite>('GroupInvite', groupInviteSchema);

export default GroupInviteModel;
