import crypto from 'crypto';
import { EmailVerificationLinkModel, UserModel } from '@vext/database';
import { sendVerificationLinkEmail } from './mailer.service';

export const VERIFICATION_LINK_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function sha256(value: string): string {
    return crypto.createHash('sha256').update(value).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
    if (a.length !== b.length || a.length === 0) return false;
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

/** Public base of the API, as reachable from a mail client (e.g. https://hoopslive.ch/vext). */
export function publicApiBase(): string {
    const raw = process.env.PUBLIC_API_URL || process.env.BACKEND_URL || 'https://hoopslive.ch/vext';
    return raw.replace(/\/+$/, '');
}

export function verificationLinkUrl(token: string): string {
    return `${publicApiBase()}/api/auth/verify-email?token=${encodeURIComponent(token)}`;
}

export interface IssuedVerification {
    verificationId: string;
    pollSecret: string;
    expiresIn: number;
}

/**
 * Creates a confirmation link, e-mails it, and returns what the requesting device needs to wait
 * for the click. Earlier links stay valid until they expire: clicking any of them verifies the account.
 */
export async function issueVerificationLink(user: { id: any; email: string; username: string }): Promise<IssuedVerification> {
    const token = crypto.randomBytes(32).toString('base64url');
    const pollSecret = crypto.randomBytes(32).toString('base64url');
    const email = String(user.email).toLowerCase().trim();

    const doc = await EmailVerificationLinkModel.create({
        userId: user.id,
        email,
        tokenHash: sha256(token),
        pollSecretHash: sha256(pollSecret),
        expiresAt: new Date(Date.now() + VERIFICATION_LINK_TTL_MS)
    });

    await sendVerificationLinkEmail(email, verificationLinkUrl(token), user.username);

    return {
        verificationId: String(doc._id),
        pollSecret,
        expiresIn: Math.floor(VERIFICATION_LINK_TTL_MS / 1000)
    };
}

export type ConfirmResult =
    | { status: 'verified'; username: string }
    | { status: 'invalid' }
    | { status: 'expired' };

/** Called when the user confirms from the e-mailed link. */
export async function confirmVerificationToken(token: string): Promise<ConfirmResult> {
    const clean = String(token || '').trim();
    if (!clean || clean.length > 200) return { status: 'invalid' };

    const link = await EmailVerificationLinkModel.findOne({ tokenHash: sha256(clean) });
    if (!link) return { status: 'invalid' };
    if (link.expiresAt.getTime() <= Date.now()) return { status: 'expired' };

    const user = await UserModel.findById(link.userId).select('username email is_verified').lean();
    if (!user) return { status: 'invalid' };
    // The address may have changed since the link was sent.
    if (String((user as any).email || '').toLowerCase() !== link.email) return { status: 'invalid' };

    const now = new Date();
    await UserModel.updateOne({ _id: link.userId }, { $set: { is_verified: true } });
    // Every device waiting on this account gets through, whichever link was clicked.
    await EmailVerificationLinkModel.updateMany(
        { userId: link.userId, verifiedAt: null },
        { $set: { verifiedAt: now } }
    );

    return { status: 'verified', username: String((user as any).username || '') };
}

export type VerificationStatus =
    | { status: 'pending' }
    | { status: 'verified'; userId: string }
    | { status: 'expired' }
    | { status: 'claimed' }
    | { status: 'invalid' };

/**
 * Lets the device that asked for the link wait for the click. Once verified, it gets the user id
 * exactly once (to mint its session); later calls answer `claimed`.
 */
export async function checkVerificationStatus(verificationId: string, pollSecret: string): Promise<VerificationStatus> {
    if (!/^[a-f0-9]{24}$/i.test(String(verificationId || '')) || !pollSecret) return { status: 'invalid' };

    const link = await EmailVerificationLinkModel.findById(verificationId);
    if (!link || !safeEqualHex(link.pollSecretHash, sha256(String(pollSecret)))) return { status: 'invalid' };
    if (link.claimedAt) return { status: 'claimed' };
    if (link.expiresAt.getTime() <= Date.now()) return { status: 'expired' };

    let verified = Boolean(link.verifiedAt);
    if (!verified) {
        // Verified some other way (older app with the 6-digit code, admin…).
        const user = await UserModel.findById(link.userId).select('is_verified').lean();
        verified = Boolean(user && (user as any).is_verified !== false);
    }
    if (!verified) return { status: 'pending' };

    const claimed = await EmailVerificationLinkModel.findOneAndUpdate(
        { _id: link._id, claimedAt: null },
        { $set: { claimedAt: new Date(), verifiedAt: link.verifiedAt ?? new Date() } },
        { new: true }
    );
    if (!claimed) return { status: 'claimed' };
    return { status: 'verified', userId: String(link.userId) };
}
