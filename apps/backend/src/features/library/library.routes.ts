
import { Elysia, t } from 'elysia';
import { authPlugin } from '../../utils/auth';
import { libraryService } from './library.service';
import { relayToUsers } from '../../services/wsRelay';
import { notifyUser } from '../notifications/notifications.service';
import { createMongoMarketplaceStore, purchaseListing, PurchaseError } from '../game-ownership/marketplace-purchase.service';
import { BoundedString, GameIdentifier, LIMITS, NullableText, ObjectIdString, PriceFilterQuery } from '../../utils/validation';

const GameKey = () => BoundedString(LIMITS.gameKey);
const KEY_PURPOSES = ['purchase', 'dev', 'streamer', 'external', 'promo'] as const;

function notifyGameAdded(userId: string, gameName: string | undefined): void {
    void notifyUser(userId, {
        title: 'Jeu ajouté',
        message: `${gameName || 'Le jeu'} a été ajouté à votre bibliothèque.`,
        type: 'success',
        actionUrl: '/library'
    });
}

export const libraryRoutes = new Elysia({ prefix: '/api/library' })
    .use(authPlugin)

    // Auth required group
    .guard({
    }, (app) => app
        .onBeforeHandle(({ user, set }) => {
            if (!user) {
                set.status = 401;
                return { message: 'Unauthorized' };
            }
        })
        .post('/purchase', async ({ body, user, set }) => {
            const { gameId } = body;
            try {
                const result = await libraryService.purchaseGame((user as any).id, gameId);

                if (result.success) {
                    const userId = (user as any).id;
                    void relayToUsers([String(userId)], 'transaction:success', {
                        game: {
                            game_name: result.game_name,
                            purchase_price: 0
                        },
                        newBalance: result.remainingBalance
                    });
                    notifyGameAdded(userId, result.game_name);
                }

                return result;
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: t.Object({ gameId: GameIdentifier() })
        })
        .post('/purchase-game', async ({ body, user, set }) => { // Alias
            const { gameId } = body;
            try {
                // Same logic as purchase
                const result = await libraryService.purchaseGame((user as any).id, gameId);
                if (result.success) {
                    const userId = (user as any).id;
                    void relayToUsers([String(userId)], 'transaction:success', {
                        game: {
                            game_name: result.game_name,
                            purchase_price: 0
                        },
                        newBalance: result.remainingBalance
                    });
                    notifyGameAdded(userId, result.game_name);
                }
                return result;
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: t.Object({ gameId: GameIdentifier() })
        })
        .post('/list-for-sale', async ({ body, user, set }) => {
            const { gameKey, askingPrice } = body;
            try {
                return await libraryService.listGameForSale(gameKey, askingPrice, (user as any).id);
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: t.Object({
                gameKey: GameKey(),
                askingPrice: t.Number({ minimum: 0, maximum: LIMITS.askingPrice })
            })
        })
        .post('/purchase-used', async ({ body, user, set }) => {
            const buyerId = String((user as any).id);
            const { sellerId, ownershipToken, gameKey } = body;
            try {
                const result = await purchaseListing(buyerId, sellerId, { ownershipToken, gameKey }, createMongoMarketplaceStore());

                void relayToUsers([buyerId], 'transaction:success', {
                    game: { game_name: result.gameName, purchase_price: result.price },
                    gameKey: result.gameKey
                });
                void relayToUsers([String(sellerId)], 'transaction:seller_notification', {
                    message: `Vous avez vendu ${result.gameName} pour ${result.sellerAmount} CHF.`
                });
                void notifyUser(buyerId, {
                    title: 'Achat confirmé',
                    message: `${result.gameName} a été ajouté à votre bibliothèque.`,
                    type: 'success',
                    actionUrl: '/library'
                });
                void notifyUser(sellerId, {
                    title: 'Vente réalisée',
                    message: `Vous avez vendu ${result.gameName} pour ${result.sellerAmount} CHF.`,
                    type: 'success',
                    actionUrl: '/wallet'
                });

                return result;
            } catch (err: any) {
                if (err instanceof PurchaseError) {
                    set.status = err.code === 'listing_unavailable' ? 409 : 400;
                    return { success: false, code: err.code, message: err.message };
                }
                console.error('[Library] Used game purchase failed:', err);
                set.status = 500;
                return { success: false, message: 'Erreur lors de l\'achat.' };
            }
        }, {
            body: t.Object({
                sellerId: ObjectIdString(),
                ownershipToken: t.Optional(BoundedString(LIMITS.token)),
                gameKey: t.Optional(GameKey())
            })
        })
        .get('/my-games', async ({ user }) => {
            return await libraryService.getUserOwnedGames((user as any).id);
        })
        .get('/my-sales', async ({ user }) => {
            return await libraryService.getUserActiveSales((user as any).id);
        })
        .get('/transaction-history', async ({ user }) => {
            return await libraryService.getUserTransactionHistory((user as any).id);
        })
        .post('/cancel-sale', async ({ body, user, set }) => {
            const { gameKey } = body;
            try {
                return await libraryService.cancelSale(gameKey, (user as any).id);
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: t.Object({ gameKey: GameKey() })
        })
        .post('/redeem', async ({ body, user, set }) => {
            const { key } = body;
            try {
                return await libraryService.redeemKey((user as any).id, key);
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: t.Object({ key: GameKey() })
        })
        .post('/keys/generate', async ({ body, user, set }) => {
            if (!(user as any)?.isAdmin) {
                set.status = 403;
                return { message: 'Admin access required' };
            }
            const { gameId, quantity, purpose } = body;
            try {
                return await libraryService.generateKeys(gameId, quantity, (user as any).id, purpose);
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: t.Object({
                gameId: ObjectIdString(),
                quantity: t.Integer({ minimum: 1, maximum: 1000 }),
                purpose: t.Optional(t.Union(KEY_PURPOSES.map((purpose) => t.Literal(purpose))))
            })
        })
        .get('/keys', async ({ query, user }) => {
            // Need admin check ideally
            const { gameId, used } = query;
            return await libraryService.getGeneratedKeys(gameId ?? null, (user as any).id, used === 'true' ? true : (used === 'false' ? false : null));
        }, {
            query: t.Object({
                gameId: t.Optional(ObjectIdString()),
                used: t.Optional(t.String({ maxLength: 8 }))
            })
        })
        .post('/install', async ({ body, user, set }) => {
            const { gameKey } = body;
            try {
                return await libraryService.installGame((user as any).id, gameKey);
            } catch (err: any) {
                set.status = 500;
                return { message: err.message };
            }
        }, {
            body: t.Object({ gameKey: GameKey() })
        })
        .post('/add-manual', async ({ body, user, set }) => {
            const { gameKey, gameData } = body;
            try {
                return await libraryService.addManualGame((user as any).id, gameKey, gameData);
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: t.Object({
                gameKey: GameKey(),
                gameData: t.Optional(t.Object({
                    exe_path: NullableText(1024),
                    game_name: NullableText(LIMITS.shortText),
                    description: NullableText(LIMITS.description)
                }))
            })
        })
    )
    // Public loose guard for Marketplace (optional auth)
    .get('/marketplace', async ({ user, query }) => {
        const authUser = user;

        const filters = {
            minPrice: query.minPrice,
            maxPrice: query.maxPrice,
            genre: query.genre,
            sort: query.sort
        };

        return await libraryService.getMarketplaceGames(filters, authUser ? (authUser as any).id : null);
    }, {
        query: t.Object({
            minPrice: PriceFilterQuery(),
            maxPrice: PriceFilterQuery(),
            genre: t.Optional(t.String({ maxLength: 64 })),
            sort: t.Optional(t.String({ maxLength: 32 }))
        })
    });
