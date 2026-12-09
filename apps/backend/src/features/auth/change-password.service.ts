export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export type ChangePasswordErrorCode =
    | 'no_password'
    | 'wrong_current_password'
    | 'too_short'
    | 'too_long'
    | 'same_as_current';

export type ChangePasswordResult =
    | { ok: true }
    | { ok: false; code: ChangePasswordErrorCode };

export interface ChangePasswordDeps {
    /** Returns the stored hash, or null when the account has no password (or does not exist). */
    findPasswordHash: (userId: string) => Promise<string | null>;
    savePasswordHash: (userId: string, hash: string) => Promise<void>;
    verify?: (plain: string, hash: string) => Promise<boolean>;
    hash?: (plain: string) => Promise<string>;
}

const defaultVerify = (plain: string, hash: string) => Bun.password.verify(plain, hash);
const defaultHash = (plain: string) => Bun.password.hash(plain, { algorithm: 'bcrypt', cost: 10 });

export function validateNewPassword(password: string): ChangePasswordErrorCode | null {
    if (password.length < PASSWORD_MIN_LENGTH) return 'too_short';
    if (password.length > PASSWORD_MAX_LENGTH) return 'too_long';
    return null;
}

/** Checks the current password, then stores a bcrypt hash of the new one. */
export async function changeUserPassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    deps: ChangePasswordDeps
): Promise<ChangePasswordResult> {
    const verify = deps.verify ?? defaultVerify;
    const hash = deps.hash ?? defaultHash;

    const storedHash = await deps.findPasswordHash(userId);
    if (!storedHash) return { ok: false, code: 'no_password' };

    if (!(await verify(currentPassword, storedHash))) {
        return { ok: false, code: 'wrong_current_password' };
    }

    const invalid = validateNewPassword(newPassword);
    if (invalid) return { ok: false, code: invalid };

    if (newPassword === currentPassword) return { ok: false, code: 'same_as_current' };

    await deps.savePasswordHash(userId, await hash(newPassword));
    return { ok: true };
}
