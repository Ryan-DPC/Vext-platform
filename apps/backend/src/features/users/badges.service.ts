import { BadgeModel, UserBadgeModel, UserModel, type BadgeRarity } from '@vext/database';
import { GameOwnershipModel } from '../game-ownership/game-ownership.model';
import { BlockchainTxModel } from '../library/blockchainTx.model';

export interface BadgeDefinition {
    slug: string;
    name: string;
    description: string;
    icon: string;
    rarity: BadgeRarity;
}

export interface UserBadgeStats {
    isVerified: boolean;
    createdAt?: Date;
    gamesOwnedCount: number;
    totalSpent: number;
    level: number;
    elo: number;
    hasBio: boolean;
    hasAvatar: boolean;
}

export const BADGE_CATALOG: BadgeDefinition[] = [
    {
        slug: 'early-adopter',
        name: 'Early Adopter',
        description: 'Compte vérifié lors des débuts de la plateforme VEXT.',
        icon: '🚀',
        rarity: 'rare'
    },
    {
        slug: 'big-spender',
        name: 'Big Spender',
        description: 'A dépensé au moins 500 VTX ou possède 3 jeux ou plus.',
        icon: '💎',
        rarity: 'epic'
    },
    {
        slug: 'collector',
        name: 'Collector',
        description: 'Possède au moins 5 jeux dans sa bibliothèque.',
        icon: '🎮',
        rarity: 'legendary'
    },
    {
        slug: 'veteran',
        name: 'Veteran',
        description: 'A atteint le niveau 5 ou un ELO de 1200+.',
        icon: '⚔️',
        rarity: 'rare'
    },
    {
        slug: 'profile-complete',
        name: 'Social Star',
        description: 'A complété son profil avec un avatar et une bio.',
        icon: '✨',
        rarity: 'common'
    }
];

/**
 * Pure evaluation function: returns all badge definitions earned for the given user stats.
 */
export function evaluateEligibleBadges(stats: UserBadgeStats): BadgeDefinition[] {
    const earned: BadgeDefinition[] = [];

    if (stats.isVerified && (!stats.createdAt || stats.createdAt < new Date('2027-01-01T00:00:00Z'))) {
        earned.push(BADGE_CATALOG.find(b => b.slug === 'early-adopter')!);
    }

    if (stats.totalSpent >= 500 || stats.gamesOwnedCount >= 3) {
        earned.push(BADGE_CATALOG.find(b => b.slug === 'big-spender')!);
    }

    if (stats.gamesOwnedCount >= 5) {
        earned.push(BADGE_CATALOG.find(b => b.slug === 'collector')!);
    }

    if (stats.level >= 5 || stats.elo >= 1200) {
        earned.push(BADGE_CATALOG.find(b => b.slug === 'veteran')!);
    }

    if (stats.hasBio && stats.hasAvatar) {
        earned.push(BADGE_CATALOG.find(b => b.slug === 'profile-complete')!);
    }

    return earned;
}

export class BadgesService {
    static async ensureCatalogSeeded(): Promise<void> {
        for (const def of BADGE_CATALOG) {
            await BadgeModel.updateOne(
                { slug: def.slug },
                { $setOnInsert: def },
                { upsert: true }
            );
        }
    }

    static async getUserBadges(userId: string) {
        const userBadges = await UserBadgeModel.find({ user_id: userId }).sort({ awarded_at: -1 }).lean();
        const catalogMap = new Map(BADGE_CATALOG.map(b => [b.slug, b]));

        return userBadges.map((ub: any) => {
            const def = catalogMap.get(ub.badge_slug);
            return {
                slug: ub.badge_slug,
                name: def?.name || ub.badge_slug,
                description: def?.description || '',
                icon: def?.icon || '🏆',
                rarity: def?.rarity || 'common',
                awarded_at: ub.awarded_at
            };
        });
    }

    static async evaluateAndAwardForUser(userId: string) {
        const user: any = await UserModel.findById(userId).lean();
        if (!user) {
            throw new Error('User not found');
        }

        await this.ensureCatalogSeeded();

        const [gamesOwnedCount, txAgg] = await Promise.all([
            GameOwnershipModel.countDocuments({ user_id: userId }),
            BlockchainTxModel.aggregate([
                { $match: { from_address: userId } },
                { $group: { _id: null, total: { $sum: '$amount' } } }
            ])
        ]);

        const totalSpent = txAgg[0]?.total || 0;

        const eligible = evaluateEligibleBadges({
            isVerified: Boolean(user.is_verified),
            createdAt: user.created_at ? new Date(user.created_at) : undefined,
            gamesOwnedCount,
            totalSpent,
            level: Number(user.level || 1),
            elo: Number(user.elo || 1000),
            hasBio: Boolean(user.bio && String(user.bio).trim().length > 0),
            hasAvatar: Boolean(user.profile_pic)
        });

        const existing = await UserBadgeModel.find({ user_id: userId }).lean();
        const existingSlugs = new Set(existing.map((e: any) => e.badge_slug));

        const newlyAwarded: BadgeDefinition[] = [];
        for (const badge of eligible) {
            if (!existingSlugs.has(badge.slug)) {
                await UserBadgeModel.updateOne(
                    { user_id: userId, badge_slug: badge.slug },
                    { $setOnInsert: { user_id: userId, badge_slug: badge.slug, awarded_at: new Date() } },
                    { upsert: true }
                );
                newlyAwarded.push(badge);
            }
        }

        const allBadges = await this.getUserBadges(userId);
        return { allBadges, newlyAwarded };
    }
}
