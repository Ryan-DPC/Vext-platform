import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import mongoose from 'mongoose';
import { QrLoginSessionModel, QrLoginStatus, QuickLoginCodeModel } from '@vext/database';

export const QR_SESSION_TTL_MS = 180_000; // 3 minutes
export const QUICK_CODE_TTL_MS = 90_000; // 90 seconds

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

export function generateSixDigitCode(): string {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export function buildQrPayload(challengeId: string): string {
    return `vext://qr-login?c=${encodeURIComponent(challengeId)}`;
}

export function sanitizeAuthUser<T extends Record<string, any>>(user: T | null): Record<string, any> | null {
    if (!user) return null;
    const copy: Record<string, any> = { ...user };
    delete copy.password;
    delete copy.resetPasswordToken;
    delete copy.resetPasswordExpires;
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
    pairingCode: string;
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

export interface QuickLoginCodeRecord {
    id: string;
    userId: string;
    codeHash: string;
    expiresAt: Date;
    consumedAt: Date | null;
}

export interface QrAuthStore {
    createSession(record: QrLoginSessionRecord): Promise<QrLoginSessionRecord>;
    findSessionByChallengeId(challengeId: string): Promise<QrLoginSessionRecord | null>;
    findActiveSessionByPairingCode(pairingCode: string, now: Date): Promise<QrLoginSessionRecord | null>;
    markSessionScanned(challengeId: string, userId: string, now: Date): Promise<QrLoginSessionRecord | null>;
    markSessionApproved(challengeId: string, userId: string, now: Date): Promise<QrLoginSessionRecord | null>;
    markSessionRejected(challengeId: string, userId: string, now: Date): Promise<QrLoginSessionRecord | null>;
    consumeApprovedSession(challengeId: string, now: Date): Promise<QrLoginSessionRecord | null>;

    invalidateQuickCodesForUser(userId: string, now: Date): Promise<void>;
    findActiveQuickCodeByHash(codeHash: string, now: Date): Promise<QuickLoginCodeRecord | null>;
    createQuickCode(record: Omit<QuickLoginCodeRecord, 'id'>): Promise<QuickLoginCodeRecord>;
    consumeQuickCodeByHash(codeHash: string, now: Date): Promise<QuickLoginCodeRecord | null>;
}

function toSessionRecord(doc: any): QrLoginSessionRecord {
    return {
        challengeId: doc.challengeId,
        pollSecretHash: doc.pollSecretHash,
        pairingCode: doc.pairingCode,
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

function toQuickCodeRecord(doc: any): QuickLoginCodeRecord {
    return {
        id: doc._id.toString(),
        userId: doc.userId.toString(),
        codeHash: doc.codeHash,
        expiresAt: new Date(doc.expiresAt),
        consumedAt: doc.consumedAt ? new Date(doc.consumedAt) : null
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

    async findActiveSessionByPairingCode(pairingCode: string, now: Date): Promise<QrLoginSessionRecord | null> {
        const doc = await QrLoginSessionModel.findOne({
            pairingCode,
            status: { $in: ['pending', 'scanned'] },
            expiresAt: { $gt: now }
        }).lean();
        return doc ? toSessionRecord(doc) : null;
    }

    async markSessionScanned(challengeId: string, userId: string, now: Date): Promise<QrLoginSessionRecord | null> {
        const doc = await QrLoginSessionModel.findOneAndUpdate(
            {
                challengeId,
                status: 'pending',
                expiresAt: { $gt: now }
            },
            {
                $set: {
                    status: 'scanned',
                    scannedByUserId: new mongoose.Types.ObjectId(userId),
                    scannedAt: now
                }
            },
            { new: true }
        ).lean();
        return doc ? toSessionRecord(doc) : null;
    }

    async markSessionApproved(challengeId: string, userId: string, now: Date): Promise<QrLoginSessionRecord | null> {
        const userObjectId = new mongoose.Types.ObjectId(userId);
        const doc = await QrLoginSessionModel.findOneAndUpdate(
            {
                challengeId,
                expiresAt: { $gt: now },
                $or: [
                    { status: 'pending' },
                    { status: 'scanned', scannedByUserId: userObjectId },
                    { status: 'scanned', scannedByUserId: null }
                ]
            },
            {
                $set: {
                    status: 'approved',
                    approvedByUserId: userObjectId,
                    approvedAt: now
                }
            },
            { new: true }
        ).lean();
        return doc ? toSessionRecord(doc) : null;
    }

    async markSessionRejected(challengeId: string, userId: string, now: Date): Promise<QrLoginSessionRecord | null> {
        const userObjectId = new mongoose.Types.ObjectId(userId);
        const doc = await QrLoginSessionModel.findOneAndUpdate(
            {
                challengeId,
                expiresAt: { $gt: now },
                $or: [
                    { status: 'pending' },
                    { status: 'scanned', scannedByUserId: userObjectId },
                    { status: 'scanned', scannedByUserId: null }
                ]
            },
            {
                $set: {
                    status: 'rejected'
                }
            },
            { new: true }
        ).lean();
        return doc ? toSessionRecord(doc) : null;
    }

    async consumeApprovedSession(challengeId: string, now: Date): Promise<QrLoginSessionRecord | null> {
        const doc = await QrLoginSessionModel.findOneAndUpdate(
            {
                challengeId,
                status: 'approved',
                expiresAt: { $gt: now }
            },
            {
                $set: {
                    status: 'consumed',
                    consumedAt: now
                }
            },
            { new: true }
        ).lean();
        return doc ? toSessionRecord(doc) : null;
    }

    async invalidateQuickCodesForUser(userId: string, now: Date): Promise<void> {
        await QuickLoginCodeModel.updateMany(
            {
                userId: new mongoose.Types.ObjectId(userId),
                consumedAt: null
            },
            {
                $set: { consumedAt: now }
            }
        );
    }

    async findActiveQuickCodeByHash(codeHash: string, now: Date): Promise<QuickLoginCodeRecord | null> {
        const doc = await QuickLoginCodeModel.findOne({
            codeHash,
            consumedAt: null,
            expiresAt: { $gt: now }
        }).lean();
        return doc ? toQuickCodeRecord(doc) : null;
    }

    async createQuickCode(record: Omit<QuickLoginCodeRecord, 'id'>): Promise<QuickLoginCodeRecord> {
        const doc = await QuickLoginCodeModel.create({
            userId: new mongoose.Types.ObjectId(record.userId),
            codeHash: record.codeHash,
            expiresAt: record.expiresAt,
            consumedAt: record.consumedAt
        });
        return toQuickCodeRecord(doc);
    }

    async consumeQuickCodeByHash(codeHash: string, now: Date): Promise<QuickLoginCodeRecord | null> {
        const doc = await QuickLoginCodeModel.findOneAndUpdate(
            {
                codeHash,
                consumedAt: null,
                expiresAt: { $gt: now }
            },
            {
                $set: { consumedAt: now }
            },
            { new: true }
        ).lean();
        return doc ? toQuickCodeRecord(doc) : null;
    }
}

export class InMemoryQrAuthStore implements QrAuthStore {
    private sessions = new Map<string, QrLoginSessionRecord>();
    private quickCodes: QuickLoginCodeRecord[] = [];
    private nextId = 1;

    async createSession(record: QrLoginSessionRecord): Promise<QrLoginSessionRecord> {
        const copy = { ...record };
        this.sessions.set(copy.challengeId, copy);
        return { ...copy };
    }

    async findSessionByChallengeId(challengeId: string): Promise<QrLoginSessionRecord | null> {
        const found = this.sessions.get(challengeId);
        return found ? { ...found } : null;
    }

    async findActiveSessionByPairingCode(pairingCode: string, now: Date): Promise<QrLoginSessionRecord | null> {
        for (const s of this.sessions.values()) {
            if (
                s.pairingCode === pairingCode &&
                (s.status === 'pending' || s.status === 'scanned') &&
                s.expiresAt.getTime() > now.getTime()
            ) {
                return { ...s };
            }
        }
        return null;
    }

    async markSessionScanned(challengeId: string, userId: string, now: Date): Promise<QrLoginSessionRecord | null> {
        const s = this.sessions.get(challengeId);
        if (!s || s.status !== 'pending' || s.expiresAt.getTime() <= now.getTime()) return null;
        s.status = 'scanned';
        s.scannedByUserId = userId;
        s.scannedAt = now;
        return { ...s };
    }

    async markSessionApproved(challengeId: string, userId: string, now: Date): Promise<QrLoginSessionRecord | null> {
        const s = this.sessions.get(challengeId);
        if (!s || s.expiresAt.getTime() <= now.getTime()) return null;
        const canApprove =
            s.status === 'pending' ||
            (s.status === 'scanned' && (!s.scannedByUserId || s.scannedByUserId === userId));
        if (!canApprove) return null;
        s.status = 'approved';
        s.approvedByUserId = userId;
        s.approvedAt = now;
        return { ...s };
    }

    async markSessionRejected(challengeId: string, userId: string, now: Date): Promise<QrLoginSessionRecord | null> {
        const s = this.sessions.get(challengeId);
        if (!s || s.expiresAt.getTime() <= now.getTime()) return null;
        const canReject =
            s.status === 'pending' ||
            (s.status === 'scanned' && (!s.scannedByUserId || s.scannedByUserId === userId));
        if (!canReject) return null;
        s.status = 'rejected';
        return { ...s };
    }

    async consumeApprovedSession(challengeId: string, now: Date): Promise<QrLoginSessionRecord | null> {
        const s = this.sessions.get(challengeId);
        if (!s || s.status !== 'approved' || s.expiresAt.getTime() <= now.getTime()) return null;
        s.status = 'consumed';
        s.consumedAt = now;
        return { ...s };
    }

    async invalidateQuickCodesForUser(userId: string, now: Date): Promise<void> {
        for (const q of this.quickCodes) {
            if (q.userId === userId && q.consumedAt === null) {
                q.consumedAt = now;
            }
        }
    }

    async findActiveQuickCodeByHash(codeHash: string, now: Date): Promise<QuickLoginCodeRecord | null> {
        const found = this.quickCodes.find(
            (q) => q.codeHash === codeHash && q.consumedAt === null && q.expiresAt.getTime() > now.getTime()
        );
        return found ? { ...found } : null;
    }

    async createQuickCode(record: Omit<QuickLoginCodeRecord, 'id'>): Promise<QuickLoginCodeRecord> {
        const entry: QuickLoginCodeRecord = {
            id: String(this.nextId++),
            userId: record.userId,
            codeHash: record.codeHash,
            expiresAt: record.expiresAt,
            consumedAt: record.consumedAt
        };
        this.quickCodes.push(entry);
        return { ...entry };
    }

    async consumeQuickCodeByHash(codeHash: string, now: Date): Promise<QuickLoginCodeRecord | null> {
        const found = this.quickCodes.find(
            (q) => q.codeHash === codeHash && q.consumedAt === null && q.expiresAt.getTime() > now.getTime()
        );
        if (!found) return null;
        found.consumedAt = now;
        return { ...found };
    }
}

export interface CreateSessionInput {
    deviceName?: string;
    platform?: string;
    ipAddress?: string;
    userAgent?: string;
}

export class QrAuthService {
    private readonly store: QrAuthStore;
    private readonly now: () => Date;

    constructor(store: QrAuthStore = new MongoQrAuthStore(), now: () => Date = () => new Date()) {
        this.store = store;
        this.now = now;
    }

    async createSession(input: CreateSessionInput = {}) {
        const current = this.now();
        const challengeId = randomBytes(24).toString('hex');
        const pollSecret = randomBytes(24).toString('hex');
        const pollSecretHash = sha256Hex(pollSecret);

        let pairingCode = '';
        for (let attempt = 0; attempt < 10; attempt++) {
            const candidate = generateSixDigitCode();
            const existing = await this.store.findActiveSessionByPairingCode(candidate, current);
            if (!existing) {
                pairingCode = candidate;
                break;
            }
        }
        if (!pairingCode) {
            throw new QrAuthError(503, 'Impossible de générer un code de couplage unique. Réessayez.');
        }

        const expiresAt = new Date(current.getTime() + QR_SESSION_TTL_MS);
        const record: QrLoginSessionRecord = {
            challengeId,
            pollSecretHash,
            pairingCode,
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
        };

        await this.store.createSession(record);

        return {
            challengeId,
            pollSecret,
            pairingCode,
            formattedCode: formatThreeThreeCode(pairingCode),
            qrPayload: buildQrPayload(challengeId),
            expiresAt: expiresAt.toISOString(),
            expiresIn: Math.floor(QR_SESSION_TTL_MS / 1000)
        };
    }

    async inspectSession(userId: string, input: { challengeId?: string; pairingCode?: string }) {
        const current = this.now();
        const challengeId = input.challengeId?.trim();
        const rawCode = input.pairingCode?.trim();

        let session: QrLoginSessionRecord | null = null;
        if (challengeId) {
            session = await this.store.findSessionByChallengeId(challengeId);
        } else if (rawCode) {
            const digits = normalizeSixDigits(rawCode);
            if (digits.length !== 6) {
                throw new QrAuthError(400, 'Veuillez saisir un code 3 - 3 valide à 6 chiffres.');
            }
            session = await this.store.findActiveSessionByPairingCode(digits, current);
        } else {
            throw new QrAuthError(400, 'Code QR ou code 3 - 3 requis.');
        }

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
        if (session.status === 'scanned' && session.scannedByUserId && session.scannedByUserId !== userId) {
            throw new QrAuthError(409, 'Cette session est déjà en cours de validation sur un autre appareil.');
        }

        if (session.status === 'pending') {
            const updated = await this.store.markSessionScanned(session.challengeId, userId, current);
            if (!updated) {
                throw new QrAuthError(409, 'Impossible de verrouiller cette session QR.');
            }
            session = updated;
        }

        return {
            challengeId: session.challengeId,
            pairingCode: session.pairingCode,
            formattedCode: formatThreeThreeCode(session.pairingCode),
            deviceName: session.deviceName,
            platform: session.platform,
            ipAddress: session.ipAddress,
            expiresAt: session.expiresAt.toISOString()
        };
    }

    async approveSession(userId: string, challengeId: string) {
        const current = this.now();
        const session = await this.store.findSessionByChallengeId(challengeId.trim());
        if (!session) {
            throw new QrAuthError(404, 'Session QR introuvable.');
        }
        if (session.expiresAt.getTime() <= current.getTime()) {
            throw new QrAuthError(410, 'Ce QR code a expiré.');
        }
        if (session.status === 'rejected') {
            throw new QrAuthError(410, 'Cette session a déjà été refusée.');
        }
        if (session.status === 'consumed' || session.status === 'approved') {
            throw new QrAuthError(409, 'Cette session a déjà été utilisée.');
        }
        if (session.status === 'scanned' && session.scannedByUserId && session.scannedByUserId !== userId) {
            throw new QrAuthError(409, 'Cette session appartient à un autre utilisateur.');
        }

        const approved = await this.store.markSessionApproved(session.challengeId, userId, current);
        if (!approved) {
            throw new QrAuthError(409, 'La session ne peut plus être approuvée.');
        }

        return { success: true, status: 'approved' as const };
    }

    async rejectSession(userId: string, challengeId: string) {
        const current = this.now();
        const session = await this.store.findSessionByChallengeId(challengeId.trim());
        if (!session) {
            throw new QrAuthError(404, 'Session QR introuvable.');
        }
        if (session.expiresAt.getTime() <= current.getTime()) {
            throw new QrAuthError(410, 'Ce QR code a expiré.');
        }
        if (session.status === 'consumed' || session.status === 'approved') {
            throw new QrAuthError(409, 'Cette session a déjà été approuvée.');
        }
        if (session.status === 'scanned' && session.scannedByUserId && session.scannedByUserId !== userId) {
            throw new QrAuthError(409, 'Cette session appartient à un autre utilisateur.');
        }

        const rejected = await this.store.markSessionRejected(session.challengeId, userId, current);
        if (!rejected) {
            throw new QrAuthError(409, 'La session ne peut plus être refusée.');
        }

        return { success: true, status: 'rejected' as const };
    }

    async pollSession(
        challengeId: string,
        pollSecret: string
    ): Promise<{ status: 'pending' | 'scanned' | 'rejected' | 'expired' | 'approved'; userId?: string; expiresAt?: string }> {
        const current = this.now();
        const session = await this.store.findSessionByChallengeId(challengeId.trim());
        if (!session) {
            return { status: 'expired' };
        }

        const expectedHash = sha256Hex(pollSecret);
        if (!safeCompareHex(expectedHash, session.pollSecretHash)) {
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
            return {
                status: 'approved',
                userId: consumed.approvedByUserId
            };
        }

        return {
            status: session.status,
            expiresAt: session.expiresAt.toISOString()
        };
    }

    async issueQuickCode(userId: string) {
        const current = this.now();
        await this.store.invalidateQuickCodesForUser(userId, current);

        let code = '';
        let codeHash = '';
        for (let attempt = 0; attempt < 10; attempt++) {
            const candidate = generateSixDigitCode();
            const candidateHash = sha256Hex(candidate);
            const collision = await this.store.findActiveQuickCodeByHash(candidateHash, current);
            if (!collision) {
                code = candidate;
                codeHash = candidateHash;
                break;
            }
        }
        if (!code) {
            throw new QrAuthError(503, 'Impossible de générer un code rapide unique. Réessayez.');
        }

        const expiresAt = new Date(current.getTime() + QUICK_CODE_TTL_MS);
        await this.store.createQuickCode({
            userId,
            codeHash,
            expiresAt,
            consumedAt: null
        });

        return {
            code,
            formattedCode: formatThreeThreeCode(code),
            expiresAt: expiresAt.toISOString(),
            expiresIn: Math.floor(QUICK_CODE_TTL_MS / 1000)
        };
    }

    async redeemQuickCode(rawCode: string): Promise<{ userId: string } | null> {
        const current = this.now();
        const digits = normalizeSixDigits(rawCode);
        if (digits.length !== 6) {
            throw new QrAuthError(400, 'Veuillez fournir un code valide à 6 chiffres (3 - 3).');
        }
        const codeHash = sha256Hex(digits);
        const consumed = await this.store.consumeQuickCodeByHash(codeHash, current);
        if (!consumed) {
            return null;
        }
        return { userId: consumed.userId };
    }

    async revokeQuickCode(userId: string): Promise<void> {
        await this.store.invalidateQuickCodesForUser(userId, this.now());
    }
}
