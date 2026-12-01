import { S3Client } from 'bun';
import fs from 'fs';
import path from 'path';
import { sendAdminAlertEmail } from './mailer.service';

/**
 * Service de stockage objet Cloudflare R2 (compatible S3 via Bun.S3Client)
 * avec garde-fou anti-dépassement du palier gratuit :
 * - Stockage max par défaut : 9 Go (sur 10 Go gratuits)
 * - Class A (écritures/mois) : 900 000 (sur 1 000 000 gratuites)
 * - Class B (lectures/mois)  : 9 000 000 (sur 10 000 000 gratuites)
 * Quand une limite est atteinte et `allowOverage === false`, R2 est bloqué,
 * les téléchargements basculent automatiquement sur le VPS (backup), et
 * l'admin est notifié (Email + Webhook Discord/Slack + Panel Admin).
 */

const DEFAULT_MAX_STORAGE_BYTES = 9 * 1024 * 1024 * 1024; // 9 Go
const DEFAULT_MAX_CLASS_A = 900_000;
const DEFAULT_MAX_CLASS_B = 9_000_000;
const WARNING_RATIO = 0.8;
const ALERT_THROTTLE_MS = 6 * 60 * 60 * 1000;

interface QuotaLedger {
    month: string;
    objects: Record<string, number>;
    classAOps: number;
    classBOps: number;
    allowOverage: boolean;
    blocked: boolean;
    blockedReason: string | null;
    lastAlertKey: string | null;
    lastAlertAt: string | null;
}

export interface R2QuotaStatus {
    enabled: boolean;
    month: string;
    storageBytes: number;
    maxStorageBytes: number;
    classAOps: number;
    maxClassAOps: number;
    classBOps: number;
    maxClassBOps: number;
    allowOverage: boolean;
    blocked: boolean;
    blockedReason: string | null;
    percentStorage: number;
    percentClassA: number;
    percentClassB: number;
}

function getR2Config() {
    const accountId = process.env.R2_ACCOUNT_ID?.trim() || '';
    const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() || '';
    const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() || '';
    const bucket = process.env.R2_BUCKET?.trim() || '';
    const publicUrl = process.env.R2_PUBLIC_URL?.trim() || '';

    return { accountId, accessKeyId, secretAccessKey, bucket, publicUrl };
}

function getLimits() {
    const maxStorageBytes = Number(process.env.R2_MAX_STORAGE_BYTES) || DEFAULT_MAX_STORAGE_BYTES;
    const maxClassAOps = Number(process.env.R2_MAX_CLASS_A_MONTHLY) || DEFAULT_MAX_CLASS_A;
    const maxClassBOps = Number(process.env.R2_MAX_CLASS_B_MONTHLY) || DEFAULT_MAX_CLASS_B;
    return { maxStorageBytes, maxClassAOps, maxClassBOps };
}

function currentMonthKey(): string {
    return new Date().toISOString().slice(0, 7);
}

function defaultAllowOverage(): boolean {
    const val = (process.env.R2_ALLOW_OVERAGE || '').trim().toLowerCase();
    return val === 'true' || val === '1';
}

function ledgerPath(): string {
    const root = path.resolve(process.env.STORAGE_PATH || './storage');
    return path.join(root, 'r2-quota.json');
}

function sumStorageBytes(objects: Record<string, number>): number {
    return Object.values(objects).reduce((acc, size) => acc + (Number.isFinite(size) ? size : 0), 0);
}

function loadLedger(): QuotaLedger {
    const month = currentMonthKey();
    const p = ledgerPath();
    let ledger: QuotaLedger = {
        month,
        objects: {},
        classAOps: 0,
        classBOps: 0,
        allowOverage: defaultAllowOverage(),
        blocked: false,
        blockedReason: null,
        lastAlertKey: null,
        lastAlertAt: null
    };

    try {
        if (fs.existsSync(p)) {
            const raw = JSON.parse(fs.readFileSync(p, 'utf-8'));
            if (raw && typeof raw === 'object') {
                ledger = {
                    month: typeof raw.month === 'string' ? raw.month : month,
                    objects: raw.objects && typeof raw.objects === 'object' ? raw.objects : {},
                    classAOps: Number(raw.classAOps) || 0,
                    classBOps: Number(raw.classBOps) || 0,
                    allowOverage: typeof raw.allowOverage === 'boolean' ? raw.allowOverage : defaultAllowOverage(),
                    blocked: Boolean(raw.blocked),
                    blockedReason: typeof raw.blockedReason === 'string' ? raw.blockedReason : null,
                    lastAlertKey: typeof raw.lastAlertKey === 'string' ? raw.lastAlertKey : null,
                    lastAlertAt: typeof raw.lastAlertAt === 'string' ? raw.lastAlertAt : null
                };
            }
        }
    } catch {
        // Repli sur un ledger propre si le JSON est corrompu
    }

    // Réinitialisation mensuelle des compteurs d'opérations Class A / Class B
    if (ledger.month !== month) {
        ledger.month = month;
        ledger.classAOps = 0;
        ledger.classBOps = 0;
        if (ledger.blockedReason && /Class [AB]/i.test(ledger.blockedReason)) {
            ledger.blocked = false;
            ledger.blockedReason = null;
        }
        saveLedger(ledger);
    }

    return ledger;
}

function saveLedger(ledger: QuotaLedger): void {
    const p = ledgerPath();
    const dir = path.dirname(p);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${p}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(ledger, null, 2));
    fs.renameSync(tmp, p);
}

function formatPct(used: number, max: number): number {
    if (max <= 0) return 0;
    return Math.min(100, Math.round((used / max) * 1000) / 10);
}

function buildStatus(ledger: QuotaLedger): R2QuotaStatus {
    const { maxStorageBytes, maxClassAOps, maxClassBOps } = getLimits();
    const storageBytes = sumStorageBytes(ledger.objects);
    return {
        enabled: isR2Enabled(),
        month: ledger.month,
        storageBytes,
        maxStorageBytes,
        classAOps: ledger.classAOps,
        maxClassAOps,
        classBOps: ledger.classBOps,
        maxClassBOps,
        allowOverage: ledger.allowOverage,
        blocked: ledger.blocked,
        blockedReason: ledger.blockedReason,
        percentStorage: formatPct(storageBytes, maxStorageBytes),
        percentClassA: formatPct(ledger.classAOps, maxClassAOps),
        percentClassB: formatPct(ledger.classBOps, maxClassBOps)
    };
}

async function notifyR2QuotaAlert(ledger: QuotaLedger, alertKey: string, subject: string, message: string): Promise<void> {
    const now = Date.now();
    const lastMs = ledger.lastAlertAt ? Date.parse(ledger.lastAlertAt) : 0;
    if (ledger.lastAlertKey === alertKey && now - lastMs < ALERT_THROTTLE_MS) {
        return;
    }

    ledger.lastAlertKey = alertKey;
    ledger.lastAlertAt = new Date(now).toISOString();
    saveLedger(ledger);

    console.warn(`[R2 Quota] ${subject}: ${message}`);

    const webhookUrl = process.env.R2_ALERT_WEBHOOK_URL?.trim();
    if (webhookUrl) {
        try {
            await fetch(webhookUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    content: `**[VEXT — R2 Quota] ${subject}**\n${message}`,
                    text: `[VEXT — R2 Quota] ${subject}\n${message}`
                })
            });
        } catch (err: any) {
            console.warn('[R2 Quota] Échec envoi webhook:', err?.message || err);
        }
    }

    const adminEmail = process.env.ADMIN_ALERT_EMAIL?.trim();
    if (adminEmail) {
        try {
            await sendAdminAlertEmail(adminEmail, subject, message);
        } catch (err: any) {
            console.warn('[R2 Quota] Échec envoi email:', err?.message || err);
        }
    }
}

function checkWarningThreshold(ledger: QuotaLedger): void {
    const { maxStorageBytes, maxClassAOps, maxClassBOps } = getLimits();
    const storageBytes = sumStorageBytes(ledger.objects);

    if (storageBytes >= maxStorageBytes * WARNING_RATIO) {
        void notifyR2QuotaAlert(
            ledger,
            'warn-storage',
            'Stockage R2 à 80%+ du seuil gratuit',
            `Stockage R2 utilisé : ${(storageBytes / 1024 ** 3).toFixed(2)} Go / ${(maxStorageBytes / 1024 ** 3).toFixed(2)} Go. Activez le dépassement dans Admin si nécessaire.`
        );
    } else if (ledger.classAOps >= maxClassAOps * WARNING_RATIO) {
        void notifyR2QuotaAlert(
            ledger,
            'warn-class-a',
            'Opérations R2 Class A à 80%+ du seuil gratuit',
            `Écritures ce mois : ${ledger.classAOps} / ${maxClassAOps}.`
        );
    } else if (ledger.classBOps >= maxClassBOps * WARNING_RATIO) {
        void notifyR2QuotaAlert(
            ledger,
            'warn-class-b',
            'Opérations R2 Class B à 80%+ du seuil gratuit',
            `Lectures ce mois : ${ledger.classBOps} / ${maxClassBOps}.`
        );
    }
}

export function isR2Enabled(): boolean {
    const { accountId, accessKeyId, secretAccessKey, bucket, publicUrl } = getR2Config();
    return Boolean(accountId && accessKeyId && secretAccessKey && bucket && publicUrl);
}

export function getR2PublicUrl(key: string): string | null {
    if (!isR2Enabled()) return null;
    const { publicUrl } = getR2Config();
    return `${publicUrl.replace(/\/+$/, '')}/${key.replace(/^\/+/, '')}`;
}

export function getR2QuotaStatus(): R2QuotaStatus {
    const ledger = loadLedger();
    return buildStatus(ledger);
}

export function setR2AllowOverage(allow: boolean): R2QuotaStatus {
    const ledger = loadLedger();
    ledger.allowOverage = Boolean(allow);

    if (ledger.allowOverage) {
        ledger.blocked = false;
        ledger.blockedReason = null;
    } else {
        const { maxStorageBytes, maxClassAOps, maxClassBOps } = getLimits();
        const storageBytes = sumStorageBytes(ledger.objects);
        if (storageBytes > maxStorageBytes) {
            ledger.blocked = true;
            ledger.blockedReason = `Stockage R2 au-dessus du plafond (${storageBytes} / ${maxStorageBytes} o)`;
        } else if (ledger.classAOps >= maxClassAOps) {
            ledger.blocked = true;
            ledger.blockedReason = `Plafond mensuel R2 Class A atteint (${ledger.classAOps} / ${maxClassAOps})`;
        } else if (ledger.classBOps >= maxClassBOps) {
            ledger.blocked = true;
            ledger.blockedReason = `Plafond mensuel R2 Class B atteint (${ledger.classBOps} / ${maxClassBOps})`;
        } else {
            ledger.blocked = false;
            ledger.blockedReason = null;
        }
    }

    saveLedger(ledger);
    return buildStatus(ledger);
}

/**
 * Vérifie si on peut servir un téléchargement depuis R2 sans dépasser le palier gratuit.
 * Si bloqué, bascule automatiquement sur le VPS et notifie l'admin.
 */
export function canServeFromR2(): boolean {
    if (!isR2Enabled()) return false;

    const ledger = loadLedger();
    const { maxClassBOps } = getLimits();

    if (!ledger.allowOverage && ledger.classBOps + 1 > maxClassBOps) {
        ledger.blocked = true;
        ledger.blockedReason = `Plafond mensuel R2 Class B atteint (${ledger.classBOps} / ${maxClassBOps})`;
        saveLedger(ledger);
        void notifyR2QuotaAlert(
            ledger,
            'block-class-b',
            'R2 bloqué (Class B) → bascule automatique sur le VPS',
            `Le plafond de ${maxClassBOps} lectures/mois a été atteint. Les téléchargements utilisent le VPS. Activez "Autoriser le dépassement" dans l'admin pour débloquer R2.`
        );
        return false;
    }

    ledger.classBOps += 1;
    saveLedger(ledger);
    checkWarningThreshold(ledger);
    return true;
}

function createR2Client(): S3Client {
    const { accountId, accessKeyId, secretAccessKey, bucket } = getR2Config();
    return new S3Client({
        accessKeyId,
        secretAccessKey,
        bucket,
        endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
        region: 'auto'
    });
}

function dataByteLength(data: Blob | Buffer | Uint8Array | ArrayBuffer): number {
    if (data instanceof Blob) return data.size;
    return data.byteLength;
}

export async function uploadToR2(
    key: string,
    data: Blob | Buffer | Uint8Array | ArrayBuffer,
    contentType?: string
): Promise<string | null> {
    if (!isR2Enabled()) return null;

    const normalizedKey = key.replace(/^\/+/, '');
    const byteLength = dataByteLength(data);
    const ledger = loadLedger();
    const { maxStorageBytes, maxClassAOps } = getLimits();

    const currentStorage = sumStorageBytes(ledger.objects);
    const previousObjSize = ledger.objects[normalizedKey] || 0;
    const projectedStorage = Math.max(0, currentStorage - previousObjSize) + byteLength;

    if (!ledger.allowOverage) {
        if (projectedStorage > maxStorageBytes) {
            ledger.blocked = true;
            ledger.blockedReason = `Plafond de stockage R2 atteint (${projectedStorage} / ${maxStorageBytes} o)`;
            saveLedger(ledger);
            await notifyR2QuotaAlert(
                ledger,
                'block-storage',
                'Upload R2 bloqué (Stockage) → conservé sur VPS',
                `L'upload de "${normalizedKey}" dépasserait le plafond de ${(maxStorageBytes / 1024 ** 3).toFixed(2)} Go. Le fichier est resté sur le VPS. Autorisez le dépassement dans Admin si vous souhaitez continuer sur R2.`
            );
            return null;
        }
        if (ledger.classAOps + 1 > maxClassAOps) {
            ledger.blocked = true;
            ledger.blockedReason = `Plafond mensuel R2 Class A atteint (${ledger.classAOps} / ${maxClassAOps})`;
            saveLedger(ledger);
            await notifyR2QuotaAlert(
                ledger,
                'block-class-a',
                'Upload R2 bloqué (Class A) → conservé sur VPS',
                `Le plafond mensuel de ${maxClassAOps} écritures R2 est atteint. Le fichier est conservé sur le VPS.`
            );
            return null;
        }
    }

    const client = createR2Client();
    await client.write(
        normalizedKey,
        data,
        contentType ? { type: contentType } : undefined
    );

    ledger.objects[normalizedKey] = byteLength;
    ledger.classAOps += 1;
    ledger.blocked = false;
    ledger.blockedReason = null;
    saveLedger(ledger);
    checkWarningThreshold(ledger);

    return getR2PublicUrl(normalizedKey);
}
