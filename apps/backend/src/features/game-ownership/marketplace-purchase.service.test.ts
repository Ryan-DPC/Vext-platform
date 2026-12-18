import { describe, expect, test } from 'bun:test';
import {
    computeSaleSplit,
    purchaseListing,
    PurchaseError,
    type ClaimedListing,
    type MarketplaceStore
} from './marketplace-purchase.service';

const SELLER = 'a'.repeat(24);
const BUYER = 'b'.repeat(24);
const OTHER_BUYER = 'c'.repeat(24);

interface Listing {
    id: string;
    owner: string;
    gameKey: string;
    token: string;
    price: number;
    forSale: boolean;
}

/** In-memory store with the same conditional semantics as the Mongo implementation. */
function makeStore(listings: Listing[], balances: Record<string, number>) {
    const sales: string[] = [];
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

    const store: MarketplaceStore = {
        async buyerOwnsGame(buyerId, gameKey) {
            await tick();
            return listings.some((l) => l.owner === buyerId && l.gameKey === gameKey);
        },
        async claimListing(sellerId, ref) {
            await tick();
            const listing = listings.find((l) =>
                l.owner === sellerId && l.forSale &&
                (ref.ownershipToken ? l.token === ref.ownershipToken : l.gameKey === ref.gameKey));
            if (!listing) return null;
            listing.forSale = false;
            return { id: listing.id, gameKey: listing.gameKey, gameName: listing.gameKey, gameId: null, ownershipToken: listing.token, askingPrice: listing.price, listedAt: null };
        },
        async releaseListing(claimed: ClaimedListing) {
            const listing = listings.find((l) => l.id === claimed.id)!;
            listing.forSale = true;
        },
        async debitIfSufficient(userId, amount) {
            await tick();
            if ((balances[userId] ?? 0) < amount) return false;
            balances[userId] = Math.round(((balances[userId] ?? 0) - amount) * 100) / 100;
            return true;
        },
        async credit(userId, amount) {
            balances[userId] = Math.round(((balances[userId] ?? 0) + amount) * 100) / 100;
        },
        async transferOwnership(claimed, buyerId) {
            await tick();
            if (listings.some((l) => l.owner === buyerId && l.gameKey === claimed.gameKey)) return false;
            listings.find((l) => l.id === claimed.id)!.owner = buyerId;
            return true;
        },
        async recordSale({ transactionId }) {
            sales.push(transactionId);
        },
        async runInTransaction(work) {
            return work();
        }
    };
    return { store, sales };
}

describe('computeSaleSplit', () => {
    test('splits a price into fees and seller share, in cents', () => {
        expect(computeSaleSplit(19.99)).toEqual({ price: 19.99, platformFee: 1, developerFee: 0.4, sellerReceives: 18.59 });
    });
});

describe('purchaseListing', () => {
    test('moves money and ownership on a valid purchase', async () => {
        const listings = [{ id: '1', owner: SELLER, gameKey: 'game-a', token: 't1', price: 10, forSale: true }];
        const balances = { [BUYER]: 15, [SELLER]: 0 };
        const { store, sales } = makeStore(listings, balances);

        const result = await purchaseListing(BUYER, SELLER, { ownershipToken: 't1' }, store);

        expect(result.price).toBe(10);
        expect(balances[BUYER]).toBe(5);
        expect(balances[SELLER]).toBe(9.3);
        expect(listings[0]!.owner).toBe(BUYER);
        expect(sales).toHaveLength(1);
    });

    test('refuses to buy your own listing', async () => {
        const { store } = makeStore([], {});
        await expect(purchaseListing(SELLER, SELLER, { ownershipToken: 't1' }, store)).rejects.toMatchObject({ code: 'own_listing' });
    });

    test('puts the listing back on sale when the buyer cannot pay', async () => {
        const listings = [{ id: '1', owner: SELLER, gameKey: 'game-a', token: 't1', price: 10, forSale: true }];
        const balances = { [BUYER]: 5, [SELLER]: 0 };
        const { store } = makeStore(listings, balances);

        await expect(purchaseListing(BUYER, SELLER, { ownershipToken: 't1' }, store)).rejects.toMatchObject({ code: 'insufficient_funds' });
        expect(listings[0]!.forSale).toBe(true);
        expect(balances).toEqual({ [BUYER]: 5, [SELLER]: 0 });
    });

    test('two concurrent purchases with funds for one: exactly one succeeds and no money is created', async () => {
        const listings = [
            { id: '1', owner: SELLER, gameKey: 'game-a', token: 't1', price: 10, forSale: true },
            { id: '2', owner: SELLER, gameKey: 'game-b', token: 't2', price: 10, forSale: true }
        ];
        const balances = { [BUYER]: 10, [SELLER]: 0 };
        const { store } = makeStore(listings, balances);

        const results = await Promise.allSettled([
            purchaseListing(BUYER, SELLER, { ownershipToken: 't1' }, store),
            purchaseListing(BUYER, SELLER, { ownershipToken: 't2' }, store)
        ]);

        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(balances[BUYER]).toBe(0);
        expect(balances[SELLER]).toBe(9.3);
        expect(listings.filter((l) => l.owner === BUYER)).toHaveLength(1);
        expect(listings.filter((l) => l.forSale)).toHaveLength(1);
    });

    test('two buyers on the same listing: only one pays and gets the game', async () => {
        const listings = [{ id: '1', owner: SELLER, gameKey: 'game-a', token: 't1', price: 10, forSale: true }];
        const balances = { [BUYER]: 10, [OTHER_BUYER]: 10, [SELLER]: 0 };
        const { store } = makeStore(listings, balances);

        const results = await Promise.allSettled([
            purchaseListing(BUYER, SELLER, { ownershipToken: 't1' }, store),
            purchaseListing(OTHER_BUYER, SELLER, { ownershipToken: 't1' }, store)
        ]);

        const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
        expect(failures).toHaveLength(1);
        expect(failures[0]!.reason).toBeInstanceOf(PurchaseError);
        expect(balances[BUYER]! + balances[OTHER_BUYER]!).toBe(10);
        expect(balances[SELLER]).toBe(9.3);
    });

    test('refunds the buyer when they got the same game elsewhere meanwhile', async () => {
        const listings = [
            { id: '1', owner: SELLER, gameKey: 'game-a', token: 't1', price: 10, forSale: true },
            { id: '2', owner: OTHER_BUYER, gameKey: 'game-a', token: 't2', price: 10, forSale: true }
        ];
        const balances = { [BUYER]: 20, [SELLER]: 0, [OTHER_BUYER]: 0 };
        const { store } = makeStore(listings, balances);

        const results = await Promise.allSettled([
            purchaseListing(BUYER, SELLER, { ownershipToken: 't1' }, store),
            purchaseListing(BUYER, OTHER_BUYER, { ownershipToken: 't2' }, store)
        ]);

        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(balances[BUYER]).toBe(10);
        expect(balances[SELLER]! + balances[OTHER_BUYER]!).toBe(9.3);
    });
});
