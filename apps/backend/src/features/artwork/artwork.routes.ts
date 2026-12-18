import { Elysia, t } from 'elysia';
import { authPlugin } from '../../utils/auth';
import { ArtworkService } from './artwork.service';

export const artworkRoutes = new Elysia({ prefix: '/api/artwork' })
    .use(authPlugin)
    .onBeforeHandle(({ user, set }) => {
        if (!user) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
    })
    .post('/resolve', async ({ body }) => ArtworkService.resolveMany(body.items.map(item => ({
        key: item.key,
        appid: item.appid !== undefined ? Number(item.appid) || undefined : undefined,
        name: item.name
    }))), {
        body: t.Object({
            items: t.Array(t.Object({
                key: t.String({ minLength: 1, maxLength: 120 }),
                appid: t.Optional(t.Union([t.Number(), t.String({ maxLength: 12 })])),
                name: t.Optional(t.String({ maxLength: 200 }))
            }), { maxItems: 100 })
        })
    });
