import { describe, expect, test } from 'bun:test';
import { changeUserPassword, validateNewPassword } from './change-password.service';

const USER_ID = '507f1f77bcf86cd799439011';

function makeStore(initialHash: string | null) {
    const state = { hash: initialHash, saves: 0 };
    return {
        state,
        deps: {
            findPasswordHash: async () => state.hash,
            savePasswordHash: async (_userId: string, hash: string) => {
                state.hash = hash;
                state.saves += 1;
            },
            verify: async (plain: string, hash: string) => hash === `hashed:${plain}`,
            hash: async (plain: string) => `hashed:${plain}`
        }
    };
}

describe('validateNewPassword', () => {
    test('rejects passwords shorter than 8 characters', () => {
        expect(validateNewPassword('short')).toBe('too_short');
    });

    test('rejects passwords longer than 128 characters', () => {
        expect(validateNewPassword('a'.repeat(129))).toBe('too_long');
    });

    test('accepts a valid password', () => {
        expect(validateNewPassword('a-solid-password')).toBeNull();
    });
});

describe('changeUserPassword', () => {
    test('stores the new hash when the current password is right', async () => {
        const { state, deps } = makeStore('hashed:old-password');
        const result = await changeUserPassword(USER_ID, 'old-password', 'new-password', deps);
        expect(result).toEqual({ ok: true });
        expect(state.hash).toBe('hashed:new-password');
        expect(state.saves).toBe(1);
    });

    test('refuses a wrong current password without saving', async () => {
        const { state, deps } = makeStore('hashed:old-password');
        const result = await changeUserPassword(USER_ID, 'not-it', 'new-password', deps);
        expect(result).toEqual({ ok: false, code: 'wrong_current_password' });
        expect(state.saves).toBe(0);
    });

    test('checks the current password before validating the new one', async () => {
        const { deps } = makeStore('hashed:old-password');
        const result = await changeUserPassword(USER_ID, 'not-it', 'x', deps);
        expect(result).toEqual({ ok: false, code: 'wrong_current_password' });
    });

    test('refuses a too short new password', async () => {
        const { state, deps } = makeStore('hashed:old-password');
        const result = await changeUserPassword(USER_ID, 'old-password', 'short', deps);
        expect(result).toEqual({ ok: false, code: 'too_short' });
        expect(state.saves).toBe(0);
    });

    test('refuses reusing the current password', async () => {
        const { deps } = makeStore('hashed:old-password');
        const result = await changeUserPassword(USER_ID, 'old-password', 'old-password', deps);
        expect(result).toEqual({ ok: false, code: 'same_as_current' });
    });

    test('refuses accounts without a password', async () => {
        const { deps } = makeStore(null);
        const result = await changeUserPassword(USER_ID, 'anything', 'new-password', deps);
        expect(result).toEqual({ ok: false, code: 'no_password' });
    });

    test('works with the real bcrypt hashing', async () => {
        let stored = await Bun.password.hash('old-password', { algorithm: 'bcrypt', cost: 4 });
        const result = await changeUserPassword(USER_ID, 'old-password', 'new-password', {
            findPasswordHash: async () => stored,
            savePasswordHash: async (_userId, hash) => {
                stored = hash;
            }
        });
        expect(result).toEqual({ ok: true });
        expect(await Bun.password.verify('new-password', stored)).toBe(true);
    });
});
