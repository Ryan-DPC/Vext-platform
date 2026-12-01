import { describe, it, expect, afterEach } from 'bun:test';
import { isR2Enabled, getR2PublicUrl, uploadToR2 } from './r2.service';

const R2_KEYS = [
    'R2_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET',
    'R2_PUBLIC_URL'
] as const;

const savedEnv: Record<string, string | undefined> = Object.fromEntries(
    R2_KEYS.map((k) => [k, process.env[k]])
);

function clearR2Env() {
    for (const k of R2_KEYS) {
        delete process.env[k];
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
    afterEach(() => {
        for (const k of R2_KEYS) {
            if (savedEnv[k] === undefined) {
                delete process.env[k];
            } else {
                process.env[k] = savedEnv[k];
            }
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
});
