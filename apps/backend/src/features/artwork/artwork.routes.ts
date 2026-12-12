import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { JWT_SECRET } from '../../config/jwt';
import { ArtworkService } from './artwork.service';

export const artworkRoutes = new Elysia({ prefix: '/api/artwork' })
    .use(jwt({ name: 'jwt', secret: JWT_SECRET }))
    .derive(async ({ headers, jwt }) => {
        const auth = headers['authorization'];
        if (!auth || !auth.startsWith('Bearer ')) return { user: null };
        const payload = await jwt.verify(auth.slice(7));
        return { user: payload || null };
    })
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
