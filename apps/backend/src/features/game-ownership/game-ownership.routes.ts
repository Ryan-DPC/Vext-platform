
import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { JWT_SECRET } from '../../config/jwt';
import { GameOwnershipService } from './game-ownership.service';
import { BoundedString, LIMITS } from '../../utils/validation';

const GameKey = () => BoundedString(LIMITS.gameKey);
const OwnershipToken = () => BoundedString(LIMITS.token);
const Price = () => t.Numeric({ minimum: 0, maximum: LIMITS.askingPrice });

export const gameOwnershipRoutes = new Elysia({ prefix: '/api/game-ownership' })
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
    .get('/marketplace', async ({ query, user }) => {
        const userId = user ? (user as any).id : null;
        const filters = {
            minPrice: query.minPrice,
            maxPrice: query.maxPrice,
            genre: query.genre,
            sort: query.sort
        };
        return await GameOwnershipService.getMarketplace(filters, userId);
    }, {
        query: t.Object({
            minPrice: t.Optional(Price()),
            maxPrice: t.Optional(Price()),
            genre: t.Optional(BoundedString(64, 0)),
            sort: t.Optional(BoundedString(32, 0))
        })
    })
    .get('/stats/:gameKey', async ({ params: { gameKey } }) => {
        return await GameOwnershipService.getGameStats(gameKey);
    }, {
        params: t.Object({ gameKey: GameKey() })
    })
    .guard({
        beforeHandle: ({ user, set }: any) => {
            if (!user) {
                set.status = 401;
                return { message: 'Unauthorized' };
            }
        }
    }, (app) => app
        .get('/my-games', async ({ user }) => {
            return await GameOwnershipService.getUserGames((user as any).id);
        })
        .post('/redeem-key', async ({ body, user, set }) => {
            const { key, gameName } = body;
            try {
                return await GameOwnershipService.redeemKey((user as any).id, key, gameName);
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: t.Object({
                key: GameKey(),
                // The desktop client sends an empty name when the user leaves the field blank.
                gameName: t.Optional(BoundedString(LIMITS.gameName, 0))
            })
        })
        .post('/install', async ({ body, user, set }) => {
            const { gameKey } = body;
            try {
                return await GameOwnershipService.installGame((user as any).id, gameKey);
            } catch (err: any) {
                set.status = 404;
                return { message: err.message };
            }
        }, {
            body: t.Object({ gameKey: GameKey() })
        })
        .post('/sell', async ({ body, user, set }) => {
            const { gameKey, askingPrice } = body;
            if (!askingPrice) {
                set.status = 400;
                return { message: 'gameKey and askingPrice are required' };
            }
            try {
                return await GameOwnershipService.listForSale((user as any).id, gameKey, askingPrice);
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: t.Object({
                gameKey: GameKey(),
                askingPrice: Price()
            })
        })
        .post('/cancel-sale', async ({ body, user, set }) => {
            const { ownershipToken } = body;
            try {
                return await GameOwnershipService.cancelSale((user as any).id, ownershipToken);
            } catch (err: any) {
                set.status = 404;
                return { message: err.message };
            }
        }, {
            body: t.Object({ ownershipToken: OwnershipToken() })
        })
        .get('/my-sales', async ({ user }) => {
            return await GameOwnershipService.getActiveSales((user as any).id);
        })
        .get('/transactions', async ({ user }) => {
            return await GameOwnershipService.getTransactions((user as any).id);
        })
        .delete('/marketplace/:id', async ({ params: { id }, user, set }) => {
            try {
                return await GameOwnershipService.deleteListing((user as any).id, id);
            } catch (err: any) {
                set.status = 403;
                return { message: err.message };
            }
        }, {
            params: t.Object({ id: OwnershipToken() })
        })
    );
