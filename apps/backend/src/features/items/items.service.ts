
import { ItemModel } from './items.model';
import { UserItemModel } from './userItems.model';
import { Users } from '@vext/database';
import BlockchainTx from '../library/blockchainTx.model';
import mongoose from 'mongoose';
import crypto from 'crypto';

import { redisService } from '../../services/redis.service';
import { buildItemFilters } from './items.filters';

// Stub Cache removed, using redisService
const logger = { info: console.log, warn: console.warn, error: console.error };

export class ItemsService {
    static async getAllItems(query: Record<string, unknown> = {}) {
        try {
            const filters = buildItemFilters(query);
            const cacheKey = `items:store:${JSON.stringify(filters)}`;

            try {
                const cachedData = await redisService.get(cacheKey);
                if (cachedData) {
                    return JSON.parse(cachedData);
                }
            } catch (cacheError: any) {
                logger.warn('[Items] Redis cache error:', cacheError.message);
            }

            const docs = await ItemModel.find(filters).lean();
            const formattedDocs = docs.map((d: any) => ({ id: d._id.toString(), ...d }));

            try {
                // Cache with 24h TTL
                await redisService.setWithTTL(cacheKey, JSON.stringify(formattedDocs));
            } catch (cacheError: any) {
                logger.warn('[Items] Failed to save to Redis:', cacheError.message);
            }

            return formattedDocs;
        } catch (error) {
            logger.error('[Items] ❌ Error fetching items:', error);
            throw error;
        }
    }

    static async getItemById(itemId: string) {
        if (!mongoose.Types.ObjectId.isValid(itemId)) return null;
        const doc = await ItemModel.findById(itemId).lean();
        if (!doc) return null;
        return { id: doc._id.toString(), ...doc };
    }

    static async searchItems(query: string) {
        try {
            const docs = await ItemModel.find(
                { $text: { $search: query } },
                { score: { $meta: 'textScore' } }
            )
                .sort({ score: { $meta: 'textScore' } })
                .lean();

            if (docs.length > 0) {
                return docs.map((d: any) => ({ id: d._id.toString(), ...d }));
            }
        } catch (err: any) {
            logger.warn('[Items] Text search fallback:', err.message);
        }

        // Échappement : sinon une regex fournie par l'utilisateur peut bloquer le serveur (ReDoS)
        const regex = new RegExp(String(query).slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        const docs = await ItemModel.find({ $or: [{ name: regex }, { description: regex }] }).lean();
        return docs.map((d: any) => ({ id: d._id.toString(), ...d }));
    }

    static async getUserItems(userId: string) {
        const docs = await UserItemModel.find({ user_id: userId })
            .populate('item_id')
            .lean();
        return docs.map((d: any) => {
            const item = d.item_id as any;
            return {
                id: d._id.toString(),
                item: item ? {
                    id: item._id ? item._id.toString() : item.id,
                    name: item.name,
                    description: item.description,
                    price: item.price,
                    image_url: d.user_image_url || item.image_url,
                    item_type: item.item_type,
                    rarity: item.rarity
                } : null,
                purchased_at: d.purchased_at,
                is_equipped: d.is_equipped
            };
        }).filter(d => d.item !== null);
    }

    static async getUserItem(userId: string, itemId: string) {
        const doc = await UserItemModel.findOne({ user_id: userId, item_id: itemId })
            .populate('item_id')
            .lean();
        if (!doc) return null;
        return {
            id: doc._id.toString(),
            item: doc.item_id,
            purchased_at: doc.purchased_at,
            is_equipped: doc.is_equipped
        };
    }

    static async addUserItem(userId: string, itemId: string, userImageUrl: string | null = null) {
        try {
            const doc = await UserItemModel.create({
                user_id: userId,
                item_id: itemId,
                user_image_url: userImageUrl
            });
            return doc._id.toString();
        } catch (error: any) {
            if (error.code === 11000) {
                throw new Error('Vous possédez déjà cet item');
            }
            throw error;
        }
    }

    static async equipItem(userId: string, itemId: string) {
        const item = await this.getItemById(itemId);
        if (!item) throw new Error('Item non trouvé');

        const allUserItems = await UserItemModel.find({ user_id: userId })
            .populate('item_id')
            .lean();

        for (const userItem of allUserItems) {
            const currentItem = userItem.item_id as any;
            if (currentItem && currentItem.item_type === (item as any).item_type) {
                await UserItemModel.updateOne(
                    { _id: userItem._id },
                    { $set: { is_equipped: false } }
                );
            }
        }

        const result = await UserItemModel.updateOne(
            { user_id: userId, item_id: itemId },
            { $set: { is_equipped: true } }
        );
        return result.modifiedCount > 0;
    }

    static async getEquippedItem(userId: string, itemType: string) {
        try {
            const userIdObj = mongoose.Types.ObjectId.isValid(userId)
                ? (typeof userId === 'string' ? new mongoose.Types.ObjectId(userId) : userId)
                : null;

            if (!userIdObj) {
                return null;
            }

            const doc = await UserItemModel.findOne({
                user_id: userIdObj,
                is_equipped: true
            })
                .populate({
                    path: 'item_id',
                    match: { item_type: itemType }
                })
                .lean();

            if (!doc || !doc.item_id) {
                return null;
            }

            const item = { ...(doc.item_id as any) };
            if (doc.user_image_url) {
                item.image_url = doc.user_image_url;
            }
            return item;
        } catch (error: any) {
            logger.error(`[getEquippedItem] ❌ Erreur:`, error.message);
            return null;
        }
    }

    static async unequipItem(userId: string, itemId: string) {
        try {
            const result = await UserItemModel.updateOne(
                { user_id: userId, item_id: itemId },
                { $set: { is_equipped: false } }
            );

            return result.modifiedCount > 0;
        } catch (error: any) {
            logger.error(`[unequipItem] ❌ Erreur:`, error.message);
            throw error;
        }
    }

    static async getAll(userId: string | null = null, filters: any = {}) {
        try {
            const items = await this.getAllItems(filters);

            if (userId) {
                const userItems = await this.getUserItems(userId);
                const ownedItemIds = new Set(userItems.map((ui: any) => ui.item?.id));

                return items.map((item: any) => ({
                    ...item,
                    owned: ownedItemIds.has(item.id),
                    equipped: userItems.find((ui: any) => ui.item?.id === item.id && ui.is_equipped) !== undefined
                }));
            }

            return items;
        } catch (error) {
            logger.error('Erreur lors de la récupération de tous les items :', error);
            throw new Error('Erreur lors de la récupération de tous les items.');
        }
    }

    static async purchaseItem(userId: string, itemId: string) {
        try {
            const item = await this.getItemById(itemId);
            if (!item) {
                throw new Error('Item non trouvé');
            }

            if ((item as any).is_archived) {
                throw new Error('Cet item est "Legacy" (archivé) et n\'est plus disponible à l\'achat dans la boutique officielle.');
            }

            const price = Math.max(0, Number(item.price || 0));

            // The unique (user_id, item_id) index claims the item first, so parallel purchases of the
            // same item fail here; the conditional debit then makes parallel purchases of different items safe.
            const userItemId = await this.addUserItem(userId, itemId, null);

            const debited = price === 0 || await Users.decrementTokensIfSufficient(userId, price);
            if (!debited) {
                await UserItemModel.deleteOne({ _id: userItemId });
                const user = await Users.getUserById(userId);
                throw new Error(`Solde insuffisant. Vous avez ${user?.tokens ?? 0} tokens, prix: ${price} tokens`);
            }

            if (item.item_type === 'profile_picture') {
                const equippedPDP = await this.getEquippedItem(userId, 'profile_picture');
                if (!equippedPDP) {
                    await this.equipItem(userId, itemId);
                }
            }

            await BlockchainTx.create({
                transaction_id: `tx_${crypto.randomBytes(8).toString('hex')}`,
                from_address: userId,
                to_address: 'system_store',
                amount: price,
                transaction_type: 'item_purchase',
                currency: 'VTX',
                item_id: itemId,
                timestamp: new Date()
            });

            const updatedUser = await Users.getUserById(userId);
            return {
                success: true,
                remainingTokens: updatedUser?.tokens ?? 0,
                item: item
            };
        } catch (error) {
            logger.error('Erreur lors de l\'achat de l\'item :', error);
            throw error;
        } finally {
            // Invalidate cache to reflect stock/purchase changes
            try {
                await redisService.deletePattern('items:all:*');
            } catch (e) {
                logger.warn('Failed to invalidate items cache:', e);
            }
        }
    }

    static async equip(userId: string, itemId: string) {
        try {
            const userItem = await this.getUserItem(userId, itemId);
            if (!userItem) {
                throw new Error('Vous ne possédez pas cet item');
            }

            await this.equipItem(userId, itemId);

            const item = await this.getItemById(itemId);
            const newProfilePicUrl = item && item.item_type === 'profile_picture' ? item.image_url : null;

            if (newProfilePicUrl) {
                await Users.updateUserProfilePic(userId, newProfilePicUrl);
            }

            return {
                success: true,
                profile_pic_url: newProfilePicUrl
            };
        } catch (error) {
            logger.error('Erreur lors de l\'équipement de l\'item :', error);
            throw error;
        }
    }

    static async unequip(userId: string, itemId: string) {
        try {
            const userItem = await this.getUserItem(userId, itemId);
            if (!userItem) {
                throw new Error('Vous ne possédez pas cet item');
            }

            const success = await this.unequipItem(userId, itemId);
            return { success: success };
        } catch (error) {
            logger.error('Erreur lors du déséquipement de l\'item :', error);
            throw error;
        }
    }

    static async archiveItem(itemId: string) {
        try {
            const item = await ItemModel.findById(itemId);
            if (!item) {
                throw new Error('Item non trouvé');
            }

            item.is_archived = true;
            await item.save();

            try {
                await redisService.deletePattern('items:all:*');
            } catch (e) {
                logger.warn('Failed to invalidate items cache:', e);
            }

            return { success: true, message: 'Item archivé avec succès. Les propriétaires actuels le conservent.' };
        } catch (error) {
            logger.error('Erreur lors de l\'archivage de l\'item :', error);
            throw error;
        }
    }
}

export const itemsService = ItemsService;
