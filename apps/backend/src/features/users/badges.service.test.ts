import { describe, expect, test } from 'bun:test';
import { evaluateEligibleBadges } from './badges.service';

describe('système de badges (evaluateEligibleBadges)', () => {
    test('aucun badge si aucune condition remplie', () => {
        const res = evaluateEligibleBadges({
            isVerified: false,
            gamesOwnedCount: 0,
            totalSpent: 0,
            level: 1,
            elo: 1000,
            hasBio: false,
            hasAvatar: false
        });
        expect(res).toEqual([]);
    });

    test('attribue Early Adopter, Big Spender, Collector, Veteran et Social Star selon les stats', () => {
        const res = evaluateEligibleBadges({
            isVerified: true,
            createdAt: new Date('2026-06-01T00:00:00Z'),
            gamesOwnedCount: 5,
            totalSpent: 600,
            level: 6,
            elo: 1250,
            hasBio: true,
            hasAvatar: true
        });
        expect(res.map(b => b.slug)).toEqual([
            'early-adopter',
            'big-spender',
            'collector',
            'veteran',
            'profile-complete'
        ]);
    });

    test('attribue Big Spender dès 3 jeux possédés même avec 0 dépense', () => {
        const res = evaluateEligibleBadges({
            isVerified: false,
            gamesOwnedCount: 3,
            totalSpent: 0,
            level: 1,
            elo: 1000,
            hasBio: false,
            hasAvatar: false
        });
        expect(res.map(b => b.slug)).toEqual(['big-spender']);
    });
});
