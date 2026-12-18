import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import mongoose from 'mongoose';
import { QrApprovalMethod, QrDeviceKeyModel, QrLoginSessionModel, QrLoginStatus } from '@vext/database';

/** How long an unscanned QR code stays valid; the desktop silently renews it. */
export const QR_SESSION_TTL_MS = 60_000;
/** Once scanned, the number shown on the desktop stays valid this long, so a late scan still works. */
export const QR_VERIFICATION_TTL_MS = 120_000;
export const QR_MAX_VERIFICATION_ATTEMPTS = 5;
export const QR_MAX_DEVICE_KEYS_PER_USER = 5;

export class QrAuthError extends Error {
    public readonly status: number;

    constructor(status: number, message: string) {
        super(message);
        this.name = 'QrAuthError';
        this.status = status;
    }
}

export function normalizeSixDigits(raw: string): string {
    return String(raw || '').replace(/\D/g, '');
}

export function formatThreeThreeCode(digits: string): string {
    const clean = normalizeSixDigits(digits).slice(0, 6);
    if (clean.length <= 3) return clean;
    return `${clean.slice(0, 3)} - ${clean.slice(3, 6)}`;
}

export function sha256Hex(value: string): string {
    return createHash('sha256').update(value).digest('hex');
}

export function safeCompareHex(a: string, b: string): boolean {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || a.length === 0) {
        return false;
    }
    try {
        return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
    } catch {
        return false;
    }
}

/** Constant-time comparison of two short strings (hashed first so lengths never leak). */
export function safeCompareText(a: string, b: string): boolean {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length === 0 || b.length === 0) {
        return false;
    }
    return safeCompareHex(sha256Hex(a), sha256Hex(b));
}

export function generateSixDigitCode(): string {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export function buildQrPayload(challengeId: string): string {
    return `vext://qr-login?c=${encodeURIComponent(challengeId)}`;
}

/** Fields of a user document that must never leave the server. */
const PRIVATE_USER_FIELDS = [
    'password',
    'resetPasswordToken',
    'resetPasswordExpires',
    'push_tokens',
    'socket_id',
    '__v'
] as const;

export function sanitizeAuthUser<T extends Record<string, any>>(user: T | null): Record<string, any> | null {
    if (!user) return null;
    const copy: Record<string, any> = { ...user };
    for (const field of PRIVATE_USER_FIELDS) {
        delete copy[field];
    }
    if (!copy.id && copy._id) {
        copy.id = String(copy._id);
    } else if (copy.id) {
        copy.id = String(copy.id);
    }
    return copy;
}

export interface QrLoginSessionRecord {
    challengeId: string;
    pollSecretHash: string;
    verificationCode: string | null;
    verificationAttempts: number;
    approvalMethod: QrApprovalMethod | null;
    status: QrLoginStatus;
    deviceName: string;
    platform: string;
    ipAddress: string;
    userAgent: string;
    scannedByUserId: string | null;
    approvedByUserId: string | null;
    scannedAt: Date | null;
    approvedAt: Date | null;
    consumedAt: Date | null;
    expiresAt: Date;
}

export interface QrDeviceKeyRecord {
    keyId: string;
    userId: string;
    secretHash: string;
    label: string;
    lastUsedAt: Date | null;
    createdAt: Date;
}

export interface QrAuthStore {
    createSession(record: QrLoginSessionRecord): Promise<QrLoginSessionRecord>;
    findSessionByChallengeId(challengeId: string): Promise<QrLoginSessionRecord | null>;
    /** pending -> scanned, binding the session to the scanning user, setting the code to confirm and its new expiry. */
    markSessionScanned(
        challengeId: string,
        userId: string,
        verificationCode: string,
        now: Date,
        expiresAt: Date
    ): Promise<QrLoginSessionRecord | null>;
    /** Counts one wrong confirmation; the session is rejected once maxAttempts is reached. */
    registerFailedAttempt(challengeId: string, userId: string, maxAttempts: number, now: Date): Promise<QrLoginSessionRecord | null>;
    /** scanned -> approved, only for the user who scanned the QR code. */
    markSessionApproved(challengeId: string, userId: string, method: QrApprovalMethod, now: Date): Promise<QrLoginSessionRecord | null>;
    markSessionRejected(challengeId: string, userId: string, now: Date): Promise<QrLoginSessionRecord | null>;
    consumeApprovedSession(challengeId: string, now: Date): Promise<QrLoginSessionRecord | null>;

    createDeviceKey(record: QrDeviceKeyRecord): Promise<QrDeviceKeyRecord>;
    findDeviceKey(userId: string, keyId: string): Promise<QrDeviceKeyRecord | null>;
    listDeviceKeys(userId: string): Promise<QrDeviceKeyRecord[]>;
    deleteDeviceKey(userId: string, keyId: string): Promise<boolean>;
    touchDeviceKey(userId: string, keyId: string, now: Date): Promise<void>;
}

function toSessionRecord(doc: any): QrLoginSessionRecord {
    return {
        challengeId: doc.challengeId,
        pollSecretHash: doc.pollSecretHash,
        verificationCode: doc.verificationCode ?? null,
        verificationAttempts: Number(doc.verificationAttempts) || 0,
        approvalMethod: doc.approvalMethod ?? null,
        status: doc.status,
        deviceName: doc.deviceName,
        platform: doc.platform,
        ipAddress: doc.ipAddress,
        userAgent: doc.userAgent,
        scannedByUserId: doc.scannedByUserId ? doc.scannedByUserId.toString() : null,
        approvedByUserId: doc.approvedByUserId ? doc.approvedByUserId.toString() : null,
        scannedAt: doc.scannedAt ? new Date(doc.scannedAt) : null,
        approvedAt: doc.approvedAt ? new Date(doc.approvedAt) : null,
        consumedAt: doc.consumedAt ? new Date(doc.consumedAt) : null,
        expiresAt: new Date(doc.expiresAt)
    };
}

function toDeviceKeyRecord(doc: any): QrDeviceKeyRecord {
    return {
        keyId: doc.keyId,
        userId: doc.userId.toString(),
        secretHash: doc.secretHash,
        label: doc.label,
        lastUsedAt: doc.lastUsedAt ? new Date(doc.lastUsedAt) : null,
        createdAt: new Date(doc.createdAt)
    };
}

export class MongoQrAuthStore implements QrAuthStore {
    async createSession(record: QrLoginSessionRecord): Promise<QrLoginSessionRecord> {
        const doc = await QrLoginSessionModel.create(record);
        return toSessionRecord(doc);
    }

    async findSessionByChallengeId(challengeId: string): Promise<QrLoginSessionRecord | null> {
        const doc = await QrLoginSessionModel.findOne({ challengeId }).lean();
        return doc ? toSessionRecord(doc) : null;
    }

    async markSessionScanned(
        challengeId: string,
        userId: string,
        verificationCode: string,
        now: Date,
        expiresAt: Date
    ): Promise<QrLoginSessionRecord | null> {
        const doc = await QrLoginSessionModel.findOneAndUpdate(
            { challengeId, status: 'pending', expiresAt: { $gt: now } },
            {
                $set: {
                    status: 'scanned',
                    scannedByUserId: new mongoose.Types.ObjectId(userId),
                    scannedAt: now,
                    verificationCode,
                    verificationAttempts: 0,
                    expiresAt
                }
            },
            { new: true }
        ).lean();
        return doc ? toSessionRecord(doc) : null;
    }

    async registerFailedAttempt(
        challengeId: string,
        userId: string,
        maxAttempts: number,
        now: Date
    ): Promise<QrLoginSessionRecord | null> {
        const doc = await QrLoginSessionModel.findOneAndUpdate(
            {
                challengeId,
                status: 'scanned',
                scannedByUserId: new mongoose.Types.ObjectId(userId),
                expiresAt: { $gt: now }
            },
            [
                { $set: { verificationAttempts: { $add: [{ $ifNull: ['$verificationAttempts', 0] }, 1] } } },
                {
                    $set: {
                        status: {
                            $cond: [{ $gte: ['$verificationAttempts', maxAttempts] }, 'rejected', '$status']
                        }
                    }
                }
            ],
            { new: true }
        ).lean();
        return doc ? toSessionRecord(doc) : null;
    }

    async markSessionApproved(
        challengeId: string,
        userId: string,
        method: QrApprovalMethod,
        now: Date
    ): Promise<QrLoginSessionRecord | null> {
        const userObjectId = new mongoose.Types.ObjectId(userId);
        const doc = await QrLoginSessionModel.findOneAndUpdate(
            { challengeId, status: 'scanned', scannedByUserId: userObjectId, expiresAt: { $gt: now } },
            { $set: { status: 'approved', approvedByUserId: userObjectId, approvedAt: now, approvalMethod: method } },
            { new: true }
        ).lean();
        return doc ? toSessionRecord(doc) : null;
    }

    async markSessionRejected(challengeId: string, userId: string, now: Date): Promise<QrLoginSessionRecord | null> {
        const doc = await QrLoginSessionModel.findOneAndUpdate(
            {
                challengeId,
                status: 'scanned',
                scannedByUserId: new mongoose.Types.ObjectId(userId),
                expiresAt: { $gt: now }
            },
            { $set: { status: 'rejected' } },
            { new: true }
        ).lean();
        return doc ? toSessionRecord(doc) : null;
    }

    async consumeApprovedSession(challengeId: string, now: Date): Promise<QrLoginSessionRecord | null> {
        const doc = await QrLoginSessionModel.findOneAndUpdate(
            { challengeId, status: 'approved', expiresAt: { $gt: now } },
            { $set: { status: 'consumed', consumedAt: now } },
            { new: true }
        ).lean();
        return doc ? toSessionRecord(doc) : null;
    }

    async createDeviceKey(record: QrDeviceKeyRecord): Promise<QrDeviceKeyRecord> {
        const doc = await QrDeviceKeyModel.create({
            ...record,
            userId: new mongoose.Types.ObjectId(record.userId)
        });
        return toDeviceKeyRecord(doc);
    }

    async findDeviceKey(userId: string, keyId: string): Promise<QrDeviceKeyRecord | null> {
        const doc = await QrDeviceKeyModel.findOne({ keyId, userId: new mongoose.Types.ObjectId(userId) }).lean();
        return doc ? toDeviceKeyRecord(doc) : null;
    }

    async listDeviceKeys(userId: string): Promise<QrDeviceKeyRecord[]> {
        const docs = await QrDeviceKeyModel.find({ userId: new mongoose.Types.ObjectId(userId) })
            .sort({ createdAt: 1 })
            .lean();
        return docs.map(toDeviceKeyRecord);
    }

    async deleteDeviceKey(userId: string, keyId: string): Promise<boolean> {
        const result = await QrDeviceKeyModel.deleteOne({ keyId, userId: new mongoose.Types.ObjectId(userId) });
        return result.deletedCount > 0;
    }

    async touchDeviceKey(userId: string, keyId: string, now: Date): Promise<void> {
        await QrDeviceKeyModel.updateOne(
            { keyId, userId: new mongoose.Types.ObjectId(userId) },
            { $set: { lastUsedAt: now } }
        );
    }
}

export class InMemoryQrAuthStore implements QrAuthStore {
    private sessions = new Map<string, QrLoginSessionRecord>();
    private deviceKeys = new Map<string, QrDeviceKeyRecord>();

    private findLive(challengeId: string, now: Date): QrLoginSessionRecord | null {
        const s = this.sessions.get(challengeId);
        return s && s.expiresAt.getTime() > now.getTime() ? s : null;
    }

    async createSession(record: QrLoginSessionRecord): Promise<QrLoginSessionRecord> {
        const copy = { ...record };
        this.sessions.set(copy.challengeId, copy);
        return { ...copy };
    }

    async findSessionByChallengeId(challengeId: string): Promise<QrLoginSessionRecord | null> {
        const found = this.sessions.get(challengeId);
        return found ? { ...found } : null;
    }

    async markSessionScanned(
        challengeId: string,
        userId: string,
        verificationCode: string,
        now: Date,
        expiresAt: Date
    ): Promise<QrLoginSessionRecord | null> {
        const s = this.findLive(challengeId, now);
        if (!s || s.status !== 'pending') return null;
        s.status = 'scanned';
        s.scannedByUserId = userId;
        s.scannedAt = now;
        s.verificationCode = verificationCode;
        s.verificationAttempts = 0;
        s.expiresAt = expiresAt;
        return { ...s };
    }

    async registerFailedAttempt(
        challengeId: string,
        userId: string,
        maxAttempts: number,
        now: Date
    ): Promise<QrLoginSessionRecord | null> {
        const s = this.findLive(challengeId, now);
        if (!s || s.status !== 'scanned' || s.scannedByUserId !== userId) return null;
        s.verificationAttempts += 1;
        if (s.verificationAttempts >= maxAttempts) {
            s.status = 'rejected';
        }
        return { ...s };
    }

    async markSessionApproved(
        challengeId: string,
        userId: string,
        method: QrApprovalMethod,
        now: Date
    ): Promise<QrLoginSessionRecord | null> {
        const s = this.findLive(challengeId, now);
        if (!s || s.status !== 'scanned' || s.scannedByUserId !== userId) return null;
        s.status = 'approved';
        s.approvedByUserId = userId;
        s.approvedAt = now;
        s.approvalMethod = method;
        return { ...s };
    }

    async markSessionRejected(challengeId: string, userId: string, now: Date): Promise<QrLoginSessionRecord | null> {
        const s = this.findLive(challengeId, now);
        if (!s || s.status !== 'scanned' || s.scannedByUserId !== userId) return null;
        s.status = 'rejected';
        return { ...s };
    }

    async consumeApprovedSession(challengeId: string, now: Date): Promise<QrLoginSessionRecord | null> {
        const s = this.findLive(challengeId, now);
        if (!s || s.status !== 'approved') return null;
        s.status = 'consumed';
        s.consumedAt = now;
        return { ...s };
    }

    async createDeviceKey(record: QrDeviceKeyRecord): Promise<QrDeviceKeyRecord> {
        const copy = { ...record };
        this.deviceKeys.set(copy.keyId, copy);
        return { ...copy };
    }

    async findDeviceKey(userId: string, keyId: string): Promise<QrDeviceKeyRecord | null> {
        const k = this.deviceKeys.get(keyId);
        return k && k.userId === userId ? { ...k } : null;
    }

    async listDeviceKeys(userId: string): Promise<QrDeviceKeyRecord[]> {
        return [...this.deviceKeys.values()]
            .filter((k) => k.userId === userId)
            .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
            .map((k) => ({ ...k }));
    }

    async deleteDeviceKey(userId: string, keyId: string): Promise<boolean> {
        const k = this.deviceKeys.get(keyId);
        if (!k || k.userId !== userId) return false;
        this.deviceKeys.delete(keyId);
        return true;
    }

    async touchDeviceKey(userId: string, keyId: string, now: Date): Promise<void> {
        const k = this.deviceKeys.get(keyId);
        if (k && k.userId === userId) {
            k.lastUsedAt = now;
        }
    }
}

export interface CreateSessionInput {
    deviceName?: string;
    platform?: string;
    ipAddress?: string;
    userAgent?: string;
}

export type ApproveSessionInput =
    | { method: 'code'; code: string }
    | { method: 'passkey'; keyId: string; keySecret: string };

export type QrPollStatus = 'pending' | 'scanned' | 'rejected' | 'expired' | 'approved';

export interface QrPollResult {
    status: QrPollStatus;
    userId?: string;
    expiresAt?: string;
    verificationCode?: string;
    formattedCode?: string;
}

export class QrAuthService {
    private readonly store: QrAuthStore;
    private readonly now: () => Date;

    constructor(store: QrAuthStore = new MongoQrAuthStore(), now: () => Date = () => new Date()) {
        this.store = store;
        this.now = now;
    }

    /** Desktop side: only a QR code is shown at first, no code is handed out yet. */
    async createSession(input: CreateSessionInput = {}) {
        const current = this.now();
        const challengeId = randomBytes(24).toString('hex');
        const pollSecret = randomBytes(24).toString('hex');
        const expiresAt = new Date(current.getTime() + QR_SESSION_TTL_MS);

        await this.store.createSession({
            challengeId,
            pollSecretHash: sha256Hex(pollSecret),
            verificationCode: null,
            verificationAttempts: 0,
            approvalMethod: null,
            status: 'pending',
            deviceName: (input.deviceName || 'VEXT Desktop').slice(0, 80),
            platform: (input.platform || 'Unknown').slice(0, 60),
            ipAddress: (input.ipAddress || 'unknown').slice(0, 64),
            userAgent: (input.userAgent || '').slice(0, 250),
            scannedByUserId: null,
            approvedByUserId: null,
            scannedAt: null,
            approvedAt: null,
            consumedAt: null,
            expiresAt
        });

        return {
            challengeId,
            pollSecret,
            qrPayload: buildQrPayload(challengeId),
            expiresAt: expiresAt.toISOString(),
            expiresIn: Math.floor(QR_SESSION_TTL_MS / 1000)
        };
    }

    private assertSessionOpenFor(session: QrLoginSessionRecord | null, userId: string, current: Date): QrLoginSessionRecord {
        if (!session) {
            throw new QrAuthError(404, 'Session QR introuvable ou expirée.');
        }
        if (session.expiresAt.getTime() <= current.getTime()) {
            throw new QrAuthError(410, 'Ce QR code a expiré.');
        }
        if (session.status === 'rejected') {
            throw new QrAuthError(410, 'Cette session de connexion a été refusée.');
        }
        if (session.status === 'consumed' || session.status === 'approved') {
            throw new QrAuthError(409, 'Cette session a déjà été utilisée.');
        }
        if (session.status === 'scanned' && session.scannedByUserId !== userId) {
            throw new QrAuthError(409, 'Cette session est déjà en cours de validation sur un autre appareil.');
        }
        return session;
    }

    /**
     * Mobile side, right after the scan: locks the session to this user and makes the desktop
     * show the verification code. The code itself is never returned to the phone.
     */
    async inspectSession(userId: string, challengeId: string) {
        const current = this.now();
        const id = String(challengeId || '').trim();
        if (!id) {
            throw new QrAuthError(400, 'QR code requis.');
        }

        let session = this.assertSessionOpenFor(await this.store.findSessionByChallengeId(id), userId, current);

        if (session.status === 'pending') {
            // A scan in the QR's last second still leaves time to read and type the number.
            const verificationExpiresAt = new Date(current.getTime() + QR_VERIFICATION_TTL_MS);
            const updated = await this.store.markSessionScanned(
                session.challengeId,
                userId,
                generateSixDigitCode(),
                current,
                verificationExpiresAt
            );
            if (!updated) {
                throw new QrAuthError(409, 'Impossible de verrouiller cette session QR.');
            }
            session = updated;
        }

        return {
            challengeId: session.challengeId,
            deviceName: session.deviceName,
            platform: session.platform,
            ipAddress: session.ipAddress,
            expiresAt: session.expiresAt.toISOString(),
            attemptsLeft: Math.max(0, QR_MAX_VERIFICATION_ATTEMPTS - session.verificationAttempts)
        };
    }

    /** Grants the desktop session only after the code shown on the desktop or a device passkey is confirmed. */
    async approveSession(userId: string, challengeId: string, input: ApproveSessionInput) {
        const current = this.now();
        const session = this.assertSessionOpenFor(
            await this.store.findSessionByChallengeId(String(challengeId || '').trim()),
            userId,
            current
        );
        if (session.status !== 'scanned' || !session.verificationCode) {
            throw new QrAuthError(409, 'Scannez d\'abord le QR code affiché sur l\'ordinateur.');
        }

        const confirmed = input.method === 'code'
            ? safeCompareText(normalizeSixDigits(input.code), session.verificationCode)
            : await this.verifyDeviceKey(userId, input.keyId, input.keySecret);

        if (!confirmed) {
            const failed = await this.store.registerFailedAttempt(
                session.challengeId,
                userId,
                QR_MAX_VERIFICATION_ATTEMPTS,
                current
            );
            const attemptsLeft = failed ? Math.max(0, QR_MAX_VERIFICATION_ATTEMPTS - failed.verificationAttempts) : 0;
            if (!failed || failed.status === 'rejected') {
                throw new QrAuthError(410, 'Trop d\'essais incorrects. La demande de connexion a été annulée.');
            }
            throw new QrAuthError(
                400,
                input.method === 'code'
                    ? `Code incorrect. ${attemptsLeft} essai(s) restant(s).`
                    : `Passkey invalide. ${attemptsLeft} essai(s) restant(s).`
            );
        }

        const approved = await this.store.markSessionApproved(session.challengeId, userId, input.method, current);
        if (!approved) {
            throw new QrAuthError(409, 'La session ne peut plus être approuvée.');
        }
        if (input.method === 'passkey') {
            await this.store.touchDeviceKey(userId, input.keyId, current);
        }

        return { success: true, status: 'approved' as const, method: input.method };
    }

    async rejectSession(userId: string, challengeId: string) {
        const current = this.now();
        const session = await this.store.findSessionByChallengeId(String(challengeId || '').trim());
        if (!session) {
            throw new QrAuthError(404, 'Session QR introuvable.');
        }
        if (session.expiresAt.getTime() <= current.getTime()) {
            throw new QrAuthError(410, 'Ce QR code a expiré.');
        }
        if (session.status === 'consumed' || session.status === 'approved') {
            throw new QrAuthError(409, 'Cette session a déjà été approuvée.');
        }
        if (session.status !== 'scanned' || session.scannedByUserId !== userId) {
            throw new QrAuthError(409, 'Cette session appartient à un autre utilisateur.');
        }

        const rejected = await this.store.markSessionRejected(session.challengeId, userId, current);
        if (!rejected) {
            throw new QrAuthError(409, 'La session ne peut plus être refusée.');
        }

        return { success: true, status: 'rejected' as const };
    }

    async pollSession(challengeId: string, pollSecret: string): Promise<QrPollResult> {
        const current = this.now();
        const session = await this.store.findSessionByChallengeId(challengeId.trim());
        if (!session) {
            return { status: 'expired' };
        }

        if (!safeCompareHex(sha256Hex(pollSecret), session.pollSecretHash)) {
            throw new QrAuthError(401, 'Secret de session invalide.');
        }

        if (session.expiresAt.getTime() <= current.getTime() || session.status === 'consumed') {
            return { status: 'expired' };
        }

        if (session.status === 'approved') {
            const consumed = await this.store.consumeApprovedSession(session.challengeId, current);
            if (!consumed || !consumed.approvedByUserId) {
                return { status: 'expired' };
            }
            return { status: 'approved', userId: consumed.approvedByUserId };
        }

        if (session.status === 'scanned' && session.verificationCode) {
            return {
                status: 'scanned',
                expiresAt: session.expiresAt.toISOString(),
                verificationCode: session.verificationCode,
                formattedCode: formatThreeThreeCode(session.verificationCode)
            };
        }

        return { status: session.status, expiresAt: session.expiresAt.toISOString() };
    }

    /**
     * Enrolls a new passkey for this phone. The caller must have re-checked the account password,
     * so that holding an unlocked, signed-in phone is not enough to create one.
     */
    async enrollDeviceKey(userId: string, label?: string) {
        const current = this.now();
        const existing = await this.store.listDeviceKeys(userId);
        const overflow = existing.length - (QR_MAX_DEVICE_KEYS_PER_USER - 1);
        for (const stale of existing.slice(0, Math.max(0, overflow))) {
            await this.store.deleteDeviceKey(userId, stale.keyId);
        }

        const keyId = randomBytes(16).toString('hex');
        const keySecret = randomBytes(32).toString('hex');
        await this.store.createDeviceKey({
            keyId,
            userId,
            secretHash: sha256Hex(keySecret),
            label: (label || 'VEXT Mobile').slice(0, 80),
            lastUsedAt: null,
            createdAt: current
        });

        return { keyId, keySecret };
    }

    async revokeDeviceKey(userId: string, keyId: string) {
        const deleted = await this.store.deleteDeviceKey(userId, String(keyId || '').trim());
        if (!deleted) {
            throw new QrAuthError(404, 'Passkey introuvable.');
        }
        return { success: true };
    }

    private async verifyDeviceKey(userId: string, keyId: string, keySecret: string): Promise<boolean> {
        if (!keyId || !keySecret) return false;
        const key = await this.store.findDeviceKey(userId, keyId.trim());
        return Boolean(key) && safeCompareHex(sha256Hex(keySecret), key!.secretHash);
    }
}
