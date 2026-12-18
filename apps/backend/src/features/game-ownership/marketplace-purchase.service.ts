import crypto from 'crypto';
import mongoose from 'mongoose';
import { Users } from '@vext/database';
import { beginTx } from '../../utils/mongoTx';
import { GameOwnershipModel } from './game-ownership.model';
import { CommissionModel } from '../library/commissions.model';
import { BlockchainTxModel } from '../library/blockchainTx.model';
import { GameModel } from '../games/game.model';

export const PLATFORM_FEE_RATE = 0.05;
export const DEVELOPER_FEE_RATE = 0.02;
const SALE_CURRENCY = 'CHF';

export type PurchaseErrorCode =
    | 'invalid_request'
    | 'own_listing'
    | 'listing_unavailable'
    | 'already_owned'
    | 'invalid_price'
    | 'insufficient_funds';

export class PurchaseError extends Error {
    constructor(public readonly code: PurchaseErrorCode, message: string) {
        super(message);
        this.name = 'PurchaseError';
    }
}

/** Identifies a listing either by its ownership token or by its game key (legacy clients). */
export interface ListingRef {
    ownershipToken?: string;
    gameKey?: string;
}

export interface ClaimedListing {
    id: string;
    gameKey: string;
    gameName: string;
    gameId: string | null;
    ownershipToken: string | null;
    askingPrice: number;
    listedAt: Date | null;
}

export interface SaleSplit {
    price: number;
    platformFee: number;
    developerFee: number;
    sellerReceives: number;
}

export interface PurchaseResult extends SaleSplit {
    success: true;
    transactionId: string;
    gameKey: string;
    gameName: string;
    ownershipToken: string | null;
    sellerAmount: number;
}

/**
 * Persistence operations used by the purchase flow. Every operation that moves money or
 * ownership is conditional, so two concurrent purchases can never both succeed.
 */
export interface MarketplaceStore {
    buyerOwnsGame(buyerId: string, gameKey: string): Promise<boolean>;
    /** Atomically takes the listing off sale; returns null when it is no longer for sale. */
    claimListing(sellerId: string, ref: ListingRef): Promise<ClaimedListing | null>;
    /** Puts a claimed listing back on sale after a failed purchase. */
    releaseListing(listing: ClaimedListing): Promise<void>;
    /** Debits the buyer only if the balance covers the amount. */
    debitIfSufficient(userId: string, amount: number): Promise<boolean>;
    credit(userId: string, amount: number): Promise<void>;
    /** Moves the claimed listing to the buyer; returns false if the buyer already holds this game. */
    transferOwnership(listing: ClaimedListing, buyerId: string): Promise<boolean>;
    recordSale(entry: { transactionId: string; buyerId: string; sellerId: string; listing: ClaimedListing; split: SaleSplit }): Promise<void>;
    runInTransaction<T>(work: () => Promise<T>): Promise<T>;
}

function roundMoney(value: number): number {
    return Math.round(value * 100) / 100;
}

export function computeSaleSplit(price: number): SaleSplit {
    const cleanPrice = roundMoney(price);
    const platformFee = roundMoney(cleanPrice * PLATFORM_FEE_RATE);
    const developerFee = roundMoney(cleanPrice * DEVELOPER_FEE_RATE);
    return {
        price: cleanPrice,
        platformFee,
        developerFee,
        sellerReceives: roundMoney(cleanPrice - platformFee - developerFee)
    };
}

/**
 * Buys a second-hand game listing.
 * Order: claim listing, debit buyer, transfer ownership, credit seller. Each step is conditional
 * and every failure undoes the previous steps, so the flow stays safe even without Mongo transactions.
 */
export async function purchaseListing(
    buyerId: string,
    sellerId: string,
    ref: ListingRef,
    store: MarketplaceStore
): Promise<PurchaseResult> {
    if (!buyerId || !sellerId || (!ref.ownershipToken && !ref.gameKey)) {
        throw new PurchaseError('invalid_request', 'Annonce ou vendeur manquant.');
    }
    if (buyerId === sellerId) {
        throw new PurchaseError('own_listing', 'Vous ne pouvez pas acheter votre propre annonce.');
    }

    return store.runInTransaction(async () => {
        const listing = await store.claimListing(sellerId, ref);
        if (!listing) {
            throw new PurchaseError('listing_unavailable', 'Cette annonce n\'est plus disponible.');
        }

        let debited = false;
        try {
            if (await store.buyerOwnsGame(buyerId, listing.gameKey)) {
                throw new PurchaseError('already_owned', 'Vous possédez déjà ce jeu.');
            }
            if (!Number.isFinite(listing.askingPrice) || listing.askingPrice <= 0) {
                throw new PurchaseError('invalid_price', 'Prix de vente invalide.');
            }

            const split = computeSaleSplit(listing.askingPrice);
            if (!(await store.debitIfSufficient(buyerId, split.price))) {
                throw new PurchaseError('insufficient_funds', 'Solde CHF insuffisant.');
            }
            debited = true;

            if (!(await store.transferOwnership(listing, buyerId))) {
                throw new PurchaseError('already_owned', 'Vous possédez déjà ce jeu.');
            }

            await store.credit(sellerId, split.sellerReceives);

            const transactionId = `tx_${crypto.randomBytes(12).toString('hex')}`;
            await store.recordSale({ transactionId, buyerId, sellerId, listing, split });

            return {
                success: true,
                transactionId,
                gameKey: listing.gameKey,
                gameName: listing.gameName,
                ownershipToken: listing.ownershipToken,
                sellerAmount: split.sellerReceives,
                ...split
            };
        } catch (error) {
            if (debited) {
                await store.credit(buyerId, computeSaleSplit(listing.askingPrice).price);
            }
            await store.releaseListing(listing);
            throw error;
        }
    });
}

/** Mongo implementation; uses a real transaction when the deployment supports it. */
export function createMongoMarketplaceStore(): MarketplaceStore {
    let session: mongoose.ClientSession | null = null;
    const opts = () => (session ? { session } : {});

    return {
        async buyerOwnsGame(buyerId, gameKey) {
            const existing = await GameOwnershipModel.exists({ user_id: buyerId, game_key: gameKey }).session(session);
            return Boolean(existing);
        },

        async claimListing(sellerId, ref) {
            const filter: Record<string, unknown> = { user_id: sellerId, for_sale: true };
            if (ref.ownershipToken) filter.ownership_token = ref.ownershipToken;
            else filter.game_key = ref.gameKey;

            const doc = await GameOwnershipModel.findOneAndUpdate(
                filter,
                { $set: { for_sale: false, status: 'owned' } },
                { ...opts(), new: false }
            ).lean();
            if (!doc) return null;

            return {
                id: String(doc._id),
                gameKey: doc.game_key,
                gameName: doc.game_name,
                gameId: doc.game_id ? String(doc.game_id) : null,
                ownershipToken: doc.ownership_token ?? null,
                askingPrice: Number(doc.asking_price ?? 0),
                listedAt: doc.listed_at ?? null
            };
        },

        async releaseListing(listing) {
            await GameOwnershipModel.updateOne(
                { _id: listing.id, for_sale: false },
                { $set: { for_sale: true, status: 'listed_for_sale', asking_price: listing.askingPrice, listed_at: listing.listedAt ?? new Date() } },
                opts()
            );
        },

        async debitIfSufficient(userId, amount) {
            return Users.decrementBalanceIfSufficient(userId, SALE_CURRENCY, amount, session);
        },

        async credit(userId, amount) {
            await Users.incrementBalance(userId, SALE_CURRENCY, amount, session);
        },

        async transferOwnership(listing, buyerId) {
            try {
                const res = await GameOwnershipModel.updateOne(
                    { _id: listing.id, for_sale: false },
                    {
                        $set: {
                            user_id: new mongoose.Types.ObjectId(buyerId),
                            status: 'owned',
                            purchase_price: listing.askingPrice,
                            purchase_date: new Date(),
                            current_price: listing.askingPrice,
                            installed: false,
                            asking_price: null,
                            listed_at: null
                        }
                    },
                    opts()
                );
                return res.modifiedCount === 1;
            } catch (error: any) {
                // Unique index (user_id, game_key): the buyer got this game through another purchase meanwhile.
                if (error?.code === 11000) return false;
                throw error;
            }
        },

        async recordSale({ transactionId, buyerId, sellerId, listing, split }) {
            let developerId: string | null = null;
            if (listing.gameId) {
                const game = await GameModel.findById(listing.gameId, { developer: 1 }).lean();
                developerId = (game as any)?.developer ?? null;
            }
            await CommissionModel.create([
                { transaction_id: transactionId, recipient_type: 'platform', recipient_id: null, amount: split.platformFee, percentage: PLATFORM_FEE_RATE },
                { transaction_id: transactionId, recipient_type: 'developer', recipient_id: developerId, amount: split.developerFee, percentage: DEVELOPER_FEE_RATE }
            ], { ...opts(), ordered: true });
            await BlockchainTxModel.create([{
                transaction_id: transactionId,
                from_address: `user_${buyerId}`,
                to_address: `user_${sellerId}`,
                amount: split.price,
                transaction_type: 'game_sale',
                currency: SALE_CURRENCY,
                game_id: listing.gameId ? new mongoose.Types.ObjectId(listing.gameId) : undefined,
                game_key: listing.gameKey,
                ownership_token: listing.ownershipToken
            }], opts());
        },

        async runInTransaction(work) {
            session = await beginTx();
            try {
                const result = await work();
                await session.commitTransaction();
                return result;
            } catch (error) {
                if (session.inTransaction()) await session.abortTransaction();
                throw error;
            } finally {
                await session.endSession();
                session = null;
            }
        }
    };
}
