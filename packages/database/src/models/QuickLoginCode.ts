import mongoose, { Document, Schema, Model } from 'mongoose';

export interface IQuickLoginCode extends Document {
    userId: mongoose.Types.ObjectId;
    codeHash: string;
    expiresAt: Date;
    consumedAt?: Date | null;
    createdAt: Date;
}

const quickLoginCodeSchema = new Schema<IQuickLoginCode>(
    {
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
        codeHash: { type: String, required: true, index: true },
        expiresAt: { type: Date, required: true, index: { expires: 0 } },
        consumedAt: { type: Date, default: null }
    },
    { timestamps: { createdAt: true, updatedAt: false } }
);

export const QuickLoginCodeModel: Model<IQuickLoginCode> =
    mongoose.models.QuickLoginCode || mongoose.model<IQuickLoginCode>('QuickLoginCode', quickLoginCodeSchema);
