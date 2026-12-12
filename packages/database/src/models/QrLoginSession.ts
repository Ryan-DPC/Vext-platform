import mongoose, { Document, Schema, Model } from 'mongoose';

export type QrLoginStatus = 'pending' | 'scanned' | 'approved' | 'rejected' | 'consumed';
export type QrApprovalMethod = 'code' | 'passkey';

export interface IQrLoginSession extends Document {
    challengeId: string;
    pollSecretHash: string;
    /** Generated only once the QR code is scanned; shown on the desktop, typed on the phone. */
    verificationCode?: string | null;
    verificationAttempts: number;
    approvalMethod?: QrApprovalMethod | null;
    status: QrLoginStatus;
    deviceName: string;
    platform: string;
    ipAddress: string;
    userAgent: string;
    scannedByUserId?: mongoose.Types.ObjectId | null;
    approvedByUserId?: mongoose.Types.ObjectId | null;
    scannedAt?: Date | null;
    approvedAt?: Date | null;
    consumedAt?: Date | null;
    expiresAt: Date;
    createdAt: Date;
}

const qrLoginSessionSchema = new Schema<IQrLoginSession>(
    {
        challengeId: { type: String, required: true, unique: true, index: true },
        pollSecretHash: { type: String, required: true },
        verificationCode: { type: String, default: null },
        verificationAttempts: { type: Number, default: 0 },
        approvalMethod: { type: String, enum: ['code', 'passkey', null], default: null },
        status: {
            type: String,
            enum: ['pending', 'scanned', 'approved', 'rejected', 'consumed'],
            default: 'pending',
            index: true
        },
        deviceName: { type: String, default: 'VEXT Desktop' },
        platform: { type: String, default: 'Unknown' },
        ipAddress: { type: String, default: 'unknown' },
        userAgent: { type: String, default: '' },
        scannedByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
        approvedByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
        scannedAt: { type: Date, default: null },
        approvedAt: { type: Date, default: null },
        consumedAt: { type: Date, default: null },
        expiresAt: { type: Date, required: true, index: { expires: 0 } }
    },
    { timestamps: { createdAt: true, updatedAt: false } }
);

export const QrLoginSessionModel: Model<IQrLoginSession> =
    mongoose.models.QrLoginSession || mongoose.model<IQrLoginSession>('QrLoginSession', qrLoginSessionSchema);
