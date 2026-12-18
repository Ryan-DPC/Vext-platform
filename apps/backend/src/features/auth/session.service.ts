import crypto from 'crypto';
import mongoose, { Schema } from 'mongoose';
import { ACCESS_TOKEN_TTL_SECONDS, signAccessToken, type TokenSubject } from '../../utils/auth';

export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface RefreshTokenRecord {
    tokenHash: string;
    userId: string;
    familyId: string;
    expiresAt: Date;
    revokedAt: Date | null;
}

/** Persistence of refresh tokens; only SHA-256 hashes are stored. */
export interface RefreshTokenStore {
    insert(record: RefreshTokenRecord): Promise<void>;
    findByHash(tokenHash: string): Promise<RefreshTokenRecord | null>;
    /** Revokes the token only if it is still active; returns false if it was already used or revoked. */
    revokeIfActive(tokenHash: string): Promise<boolean>;
    revokeFamily(familyId: string): Promise<void>;
    revokeAllForUser(userId: string): Promise<void>;
}

export interface SessionTokens {
    token: string;
    refreshToken: string;
    expiresIn: number;
}

export type RefreshOutcome =
    | { ok: true; userId: string; tokens: SessionTokens }
    | { ok: false; reason: 'invalid' | 'expired' | 'reused' | 'unknown_user' };

function hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
}

function newRefreshToken(): string {
    return crypto.randomBytes(48).toString('base64url');
}

export class SessionService {
    constructor(
        private readonly store: RefreshTokenStore,
        private readonly findSubject: (userId: string) => Promise<TokenSubject | null>,
        private readonly now: () => number = Date.now
    ) {}

    /** Starts a session after a successful sign-in. */
    async issue(subject: TokenSubject, familyId: string = crypto.randomUUID()): Promise<SessionTokens> {
        const refreshToken = newRefreshToken();
        await this.store.insert({
            tokenHash: hashToken(refreshToken),
            userId: subject.id,
            familyId,
            expiresAt: new Date(this.now() + REFRESH_TOKEN_TTL_MS),
            revokedAt: null
        });
        return { token: signAccessToken(subject), refreshToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
    }

    /**
     * Exchanges a refresh token for a new pair (rotation). Presenting a token that was already
     * rotated means it leaked: the whole session family is revoked.
     */
    async refresh(refreshToken: string): Promise<RefreshOutcome> {
        if (!refreshToken) return { ok: false, reason: 'invalid' };
        const tokenHash = hashToken(refreshToken);
        const record = await this.store.findByHash(tokenHash);
        if (!record) return { ok: false, reason: 'invalid' };

        if (record.revokedAt) {
            await this.store.revokeFamily(record.familyId);
            return { ok: false, reason: 'reused' };
        }
        if (record.expiresAt.getTime() <= this.now()) {
            return { ok: false, reason: 'expired' };
        }
        if (!(await this.store.revokeIfActive(tokenHash))) {
            // Lost a race with a parallel refresh of the same token: treat it as reuse.
            await this.store.revokeFamily(record.familyId);
            return { ok: false, reason: 'reused' };
        }

        const subject = await this.findSubject(record.userId);
        if (!subject) {
            await this.store.revokeFamily(record.familyId);
            return { ok: false, reason: 'unknown_user' };
        }
        return { ok: true, userId: record.userId, tokens: await this.issue(subject, record.familyId) };
    }

    /** Ends one session (logout on this device). */
    async revoke(refreshToken: string): Promise<void> {
        const record = await this.store.findByHash(hashToken(refreshToken));
        if (record) await this.store.revokeFamily(record.familyId);
    }

    /** Ends every session of a user (password change, account compromise). */
    async revokeAll(userId: string): Promise<void> {
        await this.store.revokeAllForUser(userId);
    }
}

const refreshTokenSchema = new Schema(
    {
        tokenHash: { type: String, required: true, unique: true },
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
        familyId: { type: String, required: true, index: true },
        expiresAt: { type: Date, required: true },
        revokedAt: { type: Date, default: null }
    },
    { timestamps: true }
);
// Mongo removes expired tokens on its own.
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RefreshTokenModel = mongoose.models.RefreshToken || mongoose.model('RefreshToken', refreshTokenSchema);

export const mongoRefreshTokenStore: RefreshTokenStore = {
    async insert(record) {
        await RefreshTokenModel.create(record);
    },
    async findByHash(tokenHash) {
        const doc: any = await RefreshTokenModel.findOne({ tokenHash }).lean();
        if (!doc) return null;
        return {
            tokenHash: doc.tokenHash,
            userId: String(doc.userId),
            familyId: doc.familyId,
            expiresAt: new Date(doc.expiresAt),
            revokedAt: doc.revokedAt ? new Date(doc.revokedAt) : null
        };
    },
    async revokeIfActive(tokenHash) {
        const res = await RefreshTokenModel.updateOne({ tokenHash, revokedAt: null }, { $set: { revokedAt: new Date() } });
        return res.modifiedCount === 1;
    },
    async revokeFamily(familyId) {
        await RefreshTokenModel.updateMany({ familyId, revokedAt: null }, { $set: { revokedAt: new Date() } });
    },
    async revokeAllForUser(userId) {
        await RefreshTokenModel.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
    }
};

async function findSubjectById(userId: string): Promise<TokenSubject | null> {
    if (!mongoose.isValidObjectId(userId)) return null;
    const user: any = await mongoose.model('User').findById(userId, { username: 1, isAdmin: 1 }).lean();
    if (!user) return null;
    return { id: String(user._id), username: user.username, isAdmin: user.isAdmin === true };
}

export const sessionService = new SessionService(mongoRefreshTokenStore, findSubjectById);
