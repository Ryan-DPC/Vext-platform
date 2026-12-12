import mongoose, { Document, Schema, Model } from 'mongoose';

/**
 * A secret enrolled on one VEXT Mobile install, kept in the phone's secure storage behind
 * Face ID / fingerprint. Presenting it approves a desktop QR sign-in without typing the code.
 * Only the SHA-256 of the secret is stored.
 */
export interface IQrDeviceKey extends Document {
    keyId: string;
    userId: mongoose.Types.ObjectId;
    secretHash: string;
    label: string;
    lastUsedAt?: Date | null;
    createdAt: Date;
}

const qrDeviceKeySchema = new Schema<IQrDeviceKey>(
    {
        keyId: { type: String, required: true, unique: true, index: true },
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
        secretHash: { type: String, required: true },
        label: { type: String, default: 'VEXT Mobile' },
        lastUsedAt: { type: Date, default: null }
    },
    { timestamps: { createdAt: true, updatedAt: false } }
);

export const QrDeviceKeyModel: Model<IQrDeviceKey> =
    mongoose.models.QrDeviceKey || mongoose.model<IQrDeviceKey>('QrDeviceKey', qrDeviceKeySchema);
