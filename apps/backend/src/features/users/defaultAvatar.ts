import { UserModel } from '@vext/database';
import { logger } from '../../utils/logger';

/** Default avatar files shipped in apps/backend/public/avatars and served under /public/avatars. */
export const DEFAULT_AVATAR_FILES = ['avatar_blue.svg', 'avatar_green.svg', 'avatar_red.svg'] as const;

const FALLBACK_BACKEND_URL = 'https://hoopslive.ch/vext';

/** Public base URL of the backend (the /vext prefix is stripped by Caddy before reaching it). */
function backendPublicBase(): string {
    return (process.env.BACKEND_URL || FALLBACK_BACKEND_URL).replace(/\/+$/, '');
}

/** Builds the public URL of a bundled default avatar file. */
export function defaultAvatarUrl(file: string): string {
    return `${backendPublicBase()}/public/avatars/${file}`;
}

/** Picks a random bundled default avatar and returns its public URL. */
export function pickDefaultAvatarUrl(random: () => number = Math.random): string {
    const index = Math.min(DEFAULT_AVATAR_FILES.length - 1, Math.floor(random() * DEFAULT_AVATAR_FILES.length));
    return defaultAvatarUrl(DEFAULT_AVATAR_FILES[index]);
}

/**
 * Accounts created after the Cloudinary removal got `${BACKEND_URL}/avatar_x.svg`,
 * which is not served anywhere. Returns the corrected URL, or null when the value is fine.
 */
export function repairDefaultAvatarUrl(current: string | null | undefined): string | null {
    if (!current) return pickDefaultAvatarUrl();
    if (current.includes('/public/avatars/')) return null;
    const match = /\/(avatar_[a-z_]+\.svg)$/.exec(current);
    if (!match) return null;
    return defaultAvatarUrl(match[1]);
}

/** Idempotent startup repair of accounts whose default avatar URL is missing or broken. */
export async function repairBrokenDefaultAvatars(): Promise<number> {
    const candidates = await UserModel.find(
        {
            $or: [
                { profile_pic: { $in: [null, ''] } },
                { profile_pic: { $regex: /\/avatar_[a-z_]+\.svg$/, $not: /\/public\/avatars\// } }
            ]
        },
        { profile_pic: 1 }
    ).lean();

    let repaired = 0;
    for (const doc of candidates as Array<{ _id: unknown; profile_pic?: string | null }>) {
        const fixed = repairDefaultAvatarUrl(doc.profile_pic);
        if (!fixed) continue;
        await UserModel.updateOne({ _id: doc._id }, { $set: { profile_pic: fixed } });
        repaired++;
    }
    if (repaired > 0) logger.info(`Repaired ${repaired} default avatar URL(s)`);
    return repaired;
}
