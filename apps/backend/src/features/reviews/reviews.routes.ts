import { Elysia, t } from 'elysia';
import { authPlugin } from '../../utils/auth';
import { allowShared } from '../../utils/rateLimit';
import { ReviewsService } from './reviews.service';
import { GameIdentifier } from '../../utils/validation';

const gameParams = t.Object({ id: GameIdentifier() });

export const reviewsRoutes = new Elysia({ prefix: '/api/games' })
    .use(authPlugin)
    .get('/:id/reviews', async ({ params: { id }, set }) => {
        try {
            const reviews = await ReviewsService.getGameReviews(id);
            return reviews;
        } catch (error: any) {
            set.status = 500;
            return { message: error.message };
        }
    }, { params: gameParams })
    .post('/:id/reviews', async ({ params: { id }, body, user, set }) => {
        if (!user || typeof user.id !== 'string') {
            set.status = 401;
            return { message: 'Unauthorized' };
        }

        if (!(await allowShared(`review:${user.id}`, 20, 60 * 60_000))) {
            set.status = 429;
            return { message: 'Trop d\'avis publiés. Réessayez plus tard.' };
        }

        const { rating, content } = body;

        try {
            const review = await ReviewsService.addReview(user.id, id, rating, content);
            set.status = 201;
            return review;
        } catch (error: any) {
            set.status = 400;
            return { message: error.message };
        }
    }, {
        params: gameParams,
        // Integer 1..5 only. The previous `{ min, max }` keys were ignored by TypeBox,
        // so non-integer ratings used to reach the service and skew a game's average.
        body: t.Object({
            rating: t.Numeric({ minimum: 1, maximum: 5, multipleOf: 1 }),
            content: t.String({ minLength: 1, maxLength: 1000 })
        })
    });
