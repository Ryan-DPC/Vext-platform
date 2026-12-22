import { Elysia, t } from 'elysia';
import { authPlugin } from '../../utils/auth';
import { SteamCatalogService, toPublic, GENRES } from './steam-catalog.service';

/** Short text: the service falls back to its defaults for an unknown value. */
const CatalogParam = () => t.Optional(t.String({ maxLength: 32 }));

export const steamCatalogRoutes = new Elysia({ prefix: '/api/steam-catalog' })
    .use(authPlugin)
    .onBeforeHandle(({ user, set }) => {
        if (!user) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
    })
    .get('/stats', async () => SteamCatalogService.stats())
    .get('/browse', async ({ query }) => SteamCatalogService.browse(query.sort || 'new', Number(query.page) || 1, Number(query.limit) || 48, Number(query.genre) || undefined), {
        query: t.Object({ genre: CatalogParam(), sort: CatalogParam(), page: t.Optional(t.String({ pattern: '^\\d{0,6}$' })), limit: CatalogParam() })
    })
    .post('/images', async ({ body }) => SteamCatalogService.imagesFor((body.appids || []).map(Number)), {
        body: t.Object({ appids: t.Array(t.Union([t.Number(), t.String({ maxLength: 12 })]), { maxItems: 100 }) })
    })
    .get('/genres', () => GENRES)
    .get('/featured', async () => SteamCatalogService.featured())
    .get('/search', async ({ query }) => SteamCatalogService.search(query.q, Number(query.limit) || 24), {
        query: t.Object({ q: t.String({ minLength: 2, maxLength: 80 }), limit: CatalogParam() })
    })
    .get('/app/:appid', async ({ params: { appid }, query, set }) => {
        const id = Number(appid);
        if (!Number.isInteger(id) || id <= 0) {
            set.status = 400;
            return { message: 'appid invalide' };
        }
        const doc = await SteamCatalogService.getApp(id, query.cc);
        if (!doc) {
            set.status = 404;
            return { message: 'Jeu introuvable' };
        }
        return toPublic(doc);
    }, {
        params: t.Object({ appid: t.String({ maxLength: 12 }) }),
        query: t.Object({ cc: CatalogParam() })
    })
    .post('/sync', async ({ user, set }) => {
        if (!(user as any)?.isAdmin) {
            set.status = 403;
            return { error: 'Admin access required' };
        }
        // Lancé en arrière-plan : la liste complète peut prendre plusieurs minutes
        SteamCatalogService.syncAppList()
            .then(r => console.log('[SteamCatalog] app list OK', r))
            .catch(e => console.error('[SteamCatalog] app list', e.message));
        SteamCatalogService.syncFeatured().catch(e => console.error('[SteamCatalog] featured', e.message));
        return { success: true, message: 'Synchronisation lancée' };
    });
