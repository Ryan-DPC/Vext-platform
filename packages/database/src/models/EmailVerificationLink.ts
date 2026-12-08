import mongoose, { Document, Schema, Model } from 'mongoose';

/**
 * A "confirm my address" link sent by e-mail on sign-up (or on a login with an unverified account).
 *
 * - `tokenHash`: SHA-256 of the secret in the e-mailed link.
 * - `pollSecretHash`: SHA-256 of the secret handed to the device that asked for the link, so that
 *   device (and only it) can wait for the click and receive its session once.
 */
export interface IEmailVerificationLink extends Document {
    userId: mongoose.Types.ObjectId;
    email: string;
    tokenHash: string;
    pollSecretHash: string;
    expiresAt: Date;
    verifiedAt?: Date | null;
    claimedAt?: Date | null;
    createdAt: Date;
}

const emailVerificationLinkSchema = new Schema<IEmailVerificationLink>(
    {
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
        email: { type: String, required: true, lowercase: true, trim: true },
        tokenHash: { type: String, required: true, unique: true },
        pollSecretHash: { type: String, required: true },
        expiresAt: { type: Date, required: true, index: { expires: 0 } },
        verifiedAt: { type: Date, default: null },
        claimedAt: { type: Date, default: null }
    },
    { timestamps: { createdAt: true, updatedAt: false } }
);

export const EmailVerificationLinkModel: Model<IEmailVerificationLink> =
    mongoose.models.EmailVerificationLink ||
    mongoose.model<IEmailVerificationLink>('EmailVerificationLink', emailVerificationLinkSchema);
