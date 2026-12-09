
import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { JWT_SECRET } from '../../config/jwt';
import { GameCategoriesService } from './game-categories.service';
import { BoundedString, LIMITS, ObjectIdString } from '../../utils/validation';

const CategoryParams = t.Object({ id: ObjectIdString() });
const CategoryName = () => BoundedString(LIMITS.categoryName);
// The desktop client sends an empty icon when the user picks none.
const CategoryIcon = () => BoundedString(LIMITS.categoryIcon, 0);

export const gameCategoriesRoutes = new Elysia({ prefix: '/api/game-categories' })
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
    .guard({
        beforeHandle: ({ user, set }: any) => {
            if (!user) {
                set.status = 401;
                return { message: 'Unauthorized' };
            }
        }
    }, (app) => app
        .get('/', async ({ user }) => {
            return await GameCategoriesService.getUserCategories((user as any).id);
        })
        .post('/', async ({ body, user, set }) => {
            const { name, icon } = body;
            try {
                return await GameCategoriesService.createCategory((user as any).id, name, icon);
            } catch (err: any) {
                set.status = 500;
                return { message: err.message };
            }
        }, {
            body: t.Object({
                name: CategoryName(),
                icon: t.Optional(CategoryIcon())
            })
        })
        .put('/:id', async ({ params: { id }, body, user, set }) => {
            const { name, icon } = body;
            try {
                return await GameCategoriesService.updateCategory((user as any).id, id, { name, icon });
            } catch (err: any) {
                set.status = 404;
                return { message: err.message };
            }
        }, {
            params: CategoryParams,
            body: t.Object({
                name: t.Optional(CategoryName()),
                icon: t.Optional(CategoryIcon())
            })
        })
        .delete('/:id', async ({ params: { id }, user, set }) => {
            try {
                const deleted = await GameCategoriesService.deleteCategory((user as any).id, id);
                if (!deleted) {
                    set.status = 404;
                    return { message: 'Category not found' };
                }
                return { success: true, message: 'Category deleted' };
            } catch (err: any) {
                set.status = 500;
                return { message: err.message };
            }
        }, {
            params: CategoryParams
        })
        .post('/:id/assign', async ({ params: { id }, body, user, set }) => {
            const { gameKey } = body;
            try {
                return await GameCategoriesService.assignGame((user as any).id, id, gameKey);
            } catch (err: any) {
                set.status = 404;
                return { message: err.message };
            }
        }, {
            params: CategoryParams,
            body: t.Object({ gameKey: BoundedString(LIMITS.gameKey) })
        })
    );
