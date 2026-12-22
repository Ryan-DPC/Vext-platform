import mongoose from 'mongoose';

const ITEM_TYPES = ['badge', 'banner', 'profile_picture', 'avatar_frame', 'background', 'other'];
const RARITIES = ['common', 'rare', 'epic', 'legendary'];

export type ItemFilters = Record<string, unknown>;

/**
 * Builds a safe MongoDB filter for the public item store from untrusted query
 * parameters. Only whitelisted fields with primitive, enum-validated values are
 * accepted; any operator object (e.g. `$where`, `$ne`) or unknown key is dropped,
 * preventing NoSQL/server-side JavaScript injection into `ItemModel.find`.
 */
export function buildItemFilters(query: Record<string, unknown> = {}): ItemFilters {
    const filters: ItemFilters = {};

    const rawType = query.item_type ?? query.type;
    if (typeof rawType === 'string' && ITEM_TYPES.includes(rawType)) {
        filters.item_type = rawType;
    }

    const rawRarity = query.rarity;
    if (typeof rawRarity === 'string' && RARITIES.includes(rawRarity)) {
        filters.rarity = rawRarity;
    }

    const rawGameId = query.game_id;
    if (typeof rawGameId === 'string' && mongoose.Types.ObjectId.isValid(rawGameId)) {
        filters.game_id = new mongoose.Types.ObjectId(rawGameId);
    }

    if (query.is_archived === 'true' || query.is_archived === true) {
        filters.is_archived = true;
    } else if (query.is_archived === 'false' || query.is_archived === false) {
        filters.is_archived = false;
    } else {
        filters.is_archived = { $ne: true };
    }

    return filters;
}
