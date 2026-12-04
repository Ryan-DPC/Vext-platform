import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { JWT_SECRET } from '../../config/jwt';
import { PresenceService } from './presence.service';
import { TestBotService } from './test-bot.service';

const presenceBody = t.Object({
    status: t.Union([t.Literal('online'), t.Literal('in-game')]),
    gameName: t.Optional(t.String({ maxLength: 200 })),
    gameKey: t.Optional(t.String({ maxLength: 120 })),
    platform: t.Optional(t.String({ maxLength: 40 })),
    details: t.Optional(t.String({ maxLength: 200 }))
});

const auth = new Elysia({ name: 'presence-auth' })
    .use(jwt({ name: 'jwt', secret: JWT_SECRET }))
    .derive({ as: 'scoped' }, async ({ headers, jwt }) => {
        const h = headers['authorization'];
        if (!h || !h.startsWith('Bearer ')) return { user: null as any };
        const payload = await jwt.verify(h.slice(7));
        return { user: (payload || null) as any };
    })
    .onBeforeHandle({ as: 'scoped' }, ({ user, set }) => {
        if (!user?.id) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
    });

/**
 * POST /api/presence        : statut du joueur (en ligne / en jeu), envoyé par l'app desktop,
 *                             répété toutes les ~60 s pendant une partie (compte le temps de jeu).
 * POST /api/bots/presence   : statut du bot ami (simulation, lancé depuis un jeu).
 * POST /api/admin/test-bot  : crée le bot « VextBot », l'ajoute en ami et dans un groupe de test (admin).
 */
export const presenceRoutes = new Elysia()
    .use(auth)
    .post('/api/presence', async ({ user, body, set }) => {
        try {
            return await PresenceService.update(user.id, body);
        } catch (e: any) {
            set.status = 400;
            return { message: e.message };
        }
    }, { body: presenceBody })
    .post('/api/bots/presence', async ({ user, body, set }) => {
        try {
            return await PresenceService.updateBot(user.id, body);
        } catch (e: any) {
            set.status = 400;
            return { message: e.message };
        }
    }, { body: presenceBody })
    .post('/api/admin/test-bot', async ({ user, set }) => {
        if (!user.isAdmin) {
            set.status = 403;
            return { message: 'Admin access required' };
        }
        try {
            return await TestBotService.ensureForUser(user.id);
        } catch (e: any) {
            set.status = 500;
            return { message: e.message };
        }
    });
