import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
    isR2Enabled,
    getR2PublicUrl,
    uploadToR2,
    canServeFromR2,
    getR2QuotaStatus,
    setR2AllowOverage
} from './r2.service';

const ENV_KEYS = [
    'R2_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET',
    'R2_PUBLIC_URL',
    'R2_MAX_STORAGE_BYTES',
    'R2_MAX_CLASS_A_MONTHLY',
    'R2_MAX_CLASS_B_MONTHLY',
    'R2_ALLOW_OVERAGE',
    'STORAGE_PATH'
] as const;

const savedEnv: Record<string, string | undefined> = Object.fromEntries(
    ENV_KEYS.map((k) => [k, process.env[k]])
);

let tmpDir = '';

function clearR2Env() {
    for (const k of ENV_KEYS) {
        if (k !== 'STORAGE_PATH') {
            delete process.env[k];
        }
    }
}

function setFullR2Env(publicUrl = 'https://cdn.hoopslive.ch') {
    process.env.R2_ACCOUNT_ID = 'acct-123';
    process.env.R2_ACCESS_KEY_ID = 'key-123';
    process.env.R2_SECRET_ACCESS_KEY = 'secret-123';
    process.env.R2_BUCKET = 'vext-files';
    process.env.R2_PUBLIC_URL = publicUrl;
}

describe('r2.service', () => {
    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vext-r2-test-'));
        process.env.STORAGE_PATH = tmpDir;
    });

    afterEach(() => {
        for (const k of ENV_KEYS) {
            if (savedEnv[k] === undefined) {
                delete process.env[k];
            } else {
                process.env[k] = savedEnv[k];
            }
        }
        if (tmpDir && fs.existsSync(tmpDir)) {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });

    it('retourne false quand les variables R2 ne sont pas définies', () => {
        clearR2Env();
        expect(isR2Enabled()).toBe(false);
        expect(getR2PublicUrl('games/breachline-overclock/Breachline.zip')).toBeNull();
    });

    it('retourne true quand toutes les variables R2 sont définies et normalise les slashes', () => {
        setFullR2Env('https://cdn.hoopslive.ch///');
        expect(isR2Enabled()).toBe(true);
        expect(getR2PublicUrl('/games/breachline-overclock/Breachline.zip')).toBe(
            'https://cdn.hoopslive.ch/games/breachline-overclock/Breachline.zip'
        );
    });

    it('uploadToR2 retourne null lorsque R2 est désactivé', async () => {
        clearR2Env();
        const url = await uploadToR2('games/test/test.zip', new Uint8Array([1, 2, 3]), 'application/zip');
        expect(url).toBeNull();
    });

    it('bloque uploadToR2 si le plafond de stockage est dépassé et permet le basculement allowOverage', async () => {
        setFullR2Env();
        process.env.R2_MAX_STORAGE_BYTES = '10';

        const url = await uploadToR2('games/test/big.zip', new Uint8Array(20), 'application/zip');
        expect(url).toBeNull();

        const blockedStatus = getR2QuotaStatus();
        expect(blockedStatus.blocked).toBe(true);
        expect(blockedStatus.allowOverage).toBe(false);
        expect(blockedStatus.blockedReason).toContain('stockage');

        const unblockedStatus = setR2AllowOverage(true);
        expect(unblockedStatus.allowOverage).toBe(true);
        expect(unblockedStatus.blocked).toBe(false);
        expect(unblockedStatus.blockedReason).toBeNull();
    });

    it('bloque canServeFromR2 quand Class B atteint la limite puis débloque avec le booléen allowOverage', () => {
        setFullR2Env();
        process.env.R2_MAX_CLASS_B_MONTHLY = '2';

        expect(canServeFromR2()).toBe(true);
        expect(canServeFromR2()).toBe(true);
        expect(canServeFromR2()).toBe(false);

        const blocked = getR2QuotaStatus();
        expect(blocked.blocked).toBe(true);
        expect(blocked.classBOps).toBe(2);

        // Autoriser le dépassement débloque immédiatement
        const allowed = setR2AllowOverage(true);
        expect(allowed.blocked).toBe(false);
        expect(canServeFromR2()).toBe(true);

        // Rebloquer ré-évalue le quota dépassé
        const relocked = setR2AllowOverage(false);
        expect(relocked.blocked).toBe(true);
        expect(relocked.blockedReason).toContain('Class B');
    });
});
