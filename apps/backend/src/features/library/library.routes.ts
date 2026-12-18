
import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { JWT_SECRET } from '../../config/jwt';
import { libraryService } from './library.service';
import { WebSocketService } from '../../services/websocket.service';
import { notifyUser } from '../notifications/notifications.service';
import { createMongoMarketplaceStore, purchaseListing, PurchaseError } from '../game-ownership/marketplace-purchase.service';

function notifyGameAdded(userId: string, gameName: string | undefined): void {
    void notifyUser(userId, {
        title: 'Jeu ajouté',
        message: `${gameName || 'Le jeu'} a été ajouté à votre bibliothèque.`,
        type: 'success',
        actionUrl: '/library'
    });
}

export const libraryRoutes = new Elysia({ prefix: '/api/library' })
    .use(jwt({
        name: 'jwt',
        secret: JWT_SECRET
    }))
    .derive(async ({ headers, jwt }) => {
        const auth = headers['authorization'];
        if (!auth || !auth.startsWith('Bearer ')) {
            return { user: null };
        }
        const token = auth.slice(7);
        const payload = await jwt.verify(token);
        return { user: payload };
    })
    .get('/blockchain-stats', () => {
        return libraryService.getBlockchainStats();
    })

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
                    WebSocketService.publish(userId, 'transaction:success', {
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
            body: t.Object({ gameId: t.String({ minLength: 1 }) })
        })
        .post('/purchase-game', async ({ body, user, set }) => { // Alias
            const { gameId } = body;
            try {
                // Same logic as purchase
                const result = await libraryService.purchaseGame((user as any).id, gameId);
                if (result.success) {
                    const userId = (user as any).id;
                    WebSocketService.publish(userId, 'transaction:success', {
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
            body: t.Object({ gameId: t.String({ minLength: 1 }) })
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
                gameKey: t.String({ minLength: 1 }),
                askingPrice: t.Number({ minimum: 0 })
            })
        })
        .post('/purchase-used', async ({ body, user, set }) => {
            const buyerId = String((user as any).id);
            const { sellerId, ownershipToken, gameKey } = body;
            try {
                const result = await purchaseListing(buyerId, sellerId, { ownershipToken, gameKey }, createMongoMarketplaceStore());

                WebSocketService.publish(buyerId, 'transaction:success', {
                    game: { game_name: result.gameName, purchase_price: result.price },
                    gameKey: result.gameKey
                });
                WebSocketService.publish(sellerId, 'transaction:seller_notification', {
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
                sellerId: t.String({ minLength: 24, maxLength: 24 }),
                ownershipToken: t.Optional(t.String({ minLength: 1, maxLength: 128 })),
                gameKey: t.Optional(t.String({ minLength: 1, maxLength: 128 }))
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
            body: t.Object({ gameKey: t.String({ minLength: 1 }) })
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
            body: t.Object({ key: t.String({ minLength: 1 }) })
        })
        .post('/keys/generate', async ({ body, user, set }) => {
            if (!(user as any)?.isAdmin) {
                set.status = 403;
                return { message: 'Admin access required' };
            }
            const { gameId, quantity, purpose } = body;
            const qty = Number(quantity);
            if (!Number.isInteger(qty) || qty < 1 || qty > 1000) {
                set.status = 400;
                return { message: 'quantity doit être un entier entre 1 et 1000' };
            }
            try {
                return await libraryService.generateKeys(gameId, qty, (user as any).id, purpose);
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: t.Object({
                gameId: t.String({ minLength: 1 }),
                quantity: t.Number({ minimum: 1, maximum: 1000 }),
                purpose: t.Optional(t.String())
            })
        })
        .get('/keys', async ({ query, user }) => {
            // Need admin check ideally
            const { gameId, used } = query as any;
            return await libraryService.getGeneratedKeys(gameId, (user as any).id, used === 'true' ? true : (used === 'false' ? false : null));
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
            body: t.Object({ gameKey: t.String({ minLength: 1 }) })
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
                gameKey: t.String({ minLength: 1 }),
                gameData: t.Optional(t.Any())
            })
        })
    )
    // Public loose guard for Marketplace (optional auth)
    .get('/marketplace', async ({ headers, jwt, query }) => {
        let authUser: any = null;
        const auth = headers['authorization'];
        if (auth && auth.startsWith('Bearer ')) {
            const token = auth.slice(7);
            authUser = await jwt.verify(token);
        }

        const filters = {
            minPrice: query.minPrice,
            maxPrice: query.maxPrice,
            genre: query.genre,
            sort: query.sort
        };

        return await libraryService.getMarketplaceGames(filters, authUser ? (authUser as any).id : null);
    });
