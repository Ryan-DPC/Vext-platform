
import { Elysia, t } from 'elysia';
import { authPlugin } from '../../utils/auth';
import { itemsService } from './items.service';
import { LIMITS, ObjectIdString } from '../../utils/validation';

const itemIdSchema = t.Object({ itemId: ObjectIdString() });

const storeQuerySchema = t.Object({
    type: t.Optional(t.String({ maxLength: 40 })),
    item_type: t.Optional(t.String({ maxLength: 40 })),
    rarity: t.Optional(t.String({ maxLength: 40 })),
    game_id: t.Optional(t.String({ maxLength: 64 })),
    is_archived: t.Optional(t.String({ maxLength: 8 }))
});

export const itemsRoutes = new Elysia({ prefix: '/api/items' })
    .use(authPlugin)
    .get('/all', async ({ user, query }) => {
        return await itemsService.getAll(user ? (user as any).id : null, query);
    }, { query: storeQuerySchema })
    .get('/store', async ({ user, query }) => {
        return await itemsService.getAll(user ? (user as any).id : null, query);
    }, { query: storeQuerySchema })
    .get('/search', async ({ query }) => {
        return await itemsService.searchItems(query.q || '');
    }, {
        query: t.Object({ q: t.Optional(t.String({ maxLength: LIMITS.searchText })) })
    })
    // Protected Routes
    .group('', (app) => app
        .onBeforeHandle(({ user, set }) => {
            if (!user) {
                set.status = 401;
                return { message: 'Unauthorized' };
            }
        })
        .post('/purchase', async ({ body, user, set }) => {
            const { itemId } = body;
            try {
                return await itemsService.purchaseItem((user as any).id, itemId);
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: itemIdSchema
        })
        .post('/equip', async ({ body, user, set }) => {
            const { itemId } = body;
            try {
                return await itemsService.equip((user as any).id, itemId);
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: itemIdSchema
        })
        .post('/unequip', async ({ body, user, set }) => {
            const { itemId } = body;
            try {
                return await itemsService.unequip((user as any).id, itemId);
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, {
            body: itemIdSchema
        })
        .get('/my-items', async ({ user }) => {
            return await itemsService.getUserItems((user as any).id);
        })
        .delete('/:itemId', async ({ params: { itemId }, user, set }) => {
            if (!(user as any)?.isAdmin) {
                set.status = 403;
                return { message: 'Admin access required' };
            }
            try {
                return await itemsService.archiveItem(itemId);
            } catch (err: any) {
                set.status = 400;
                return { message: err.message };
            }
        }, { params: itemIdSchema })
    );
