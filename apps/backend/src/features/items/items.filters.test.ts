import { describe, expect, test } from 'bun:test';
import { buildItemFilters } from './items.filters';

/**
 * The public store endpoints (`GET /api/items/all`, `/store`) forwarded the raw
 * query object straight to `ItemModel.find`, allowing operator injection such as
 * `$where` (server-side JavaScript execution). `buildItemFilters` must keep only
 * whitelisted, enum-validated primitives and drop every operator or unknown key.
 */
describe('buildItemFilters', () => {
    test('drops operator and unknown keys', () => {
        const filters = buildItemFilters({
            $where: '1 === 1',
            price: { $gt: 0 },
            item_type: { $ne: 'badge' },
            foo: 'bar'
        } as Record<string, unknown>);

        expect(filters).toEqual({ is_archived: { $ne: true } });
    });

    test('keeps whitelisted enum values and maps type alias', () => {
        const filters = buildItemFilters({ type: 'badge', rarity: 'rare' });

        expect(filters.item_type).toBe('badge');
        expect(filters.rarity).toBe('rare');
        expect(filters.is_archived).toEqual({ $ne: true });
    });

    test('rejects invalid enum values', () => {
        const filters = buildItemFilters({ item_type: 'hacker', rarity: 'mythic' });

        expect(filters.item_type).toBeUndefined();
        expect(filters.rarity).toBeUndefined();
    });

    test('accepts a valid ObjectId game_id and rejects an invalid one', () => {
        expect(buildItemFilters({ game_id: '507f1f77bcf86cd799439011' }).game_id).toBeDefined();
        expect(buildItemFilters({ game_id: 'not-an-id' }).game_id).toBeUndefined();
    });

    test('honours an explicit is_archived flag', () => {
        expect(buildItemFilters({ is_archived: 'true' }).is_archived).toBe(true);
        expect(buildItemFilters({ is_archived: 'false' }).is_archived).toBe(false);
    });
});
