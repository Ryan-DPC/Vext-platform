import { Elysia, t } from 'elysia';
import { authPlugin } from '../../utils/auth';
import { PresenceService } from './presence.service';
import { TestBotService } from './test-bot.service';

const presenceBody = t.Object({
    status: t.Union([t.Literal('online'), t.Literal('in-game')]),
    gameName: t.Optional(t.String({ maxLength: 200 })),
    gameKey: t.Optional(t.String({ maxLength: 120 })),
    platform: t.Optional(t.String({ maxLength: 40 })),
    details: t.Optional(t.String({ maxLength: 200 }))
});


/**
 * POST /api/presence        : statut du joueur (en ligne / en jeu), envoyé par l'app desktop,
 *                             répété toutes les ~60 s pendant une partie (compte le temps de jeu).
 * POST /api/bots/presence   : statut du bot ami (simulation, lancé depuis un jeu).
 * POST /api/admin/test-bot  : crée le bot « VextBot », l'ajoute en ami et dans un groupe de test (admin).
 */
export const presenceRoutes = new Elysia()
    .use(authPlugin)
    .onBeforeHandle(({ user, set }) => {
        if (!user?.id) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
    })
    .post('/api/presence', async ({ user, body, set }) => {
        try {
            return await PresenceService.update(user!.id, body);
        } catch (e: any) {
            set.status = 400;
            return { message: e.message };
        }
    }, { body: presenceBody })
    .get('/api/presence/visibility', async ({ user, set }) => {
        try {
            return await PresenceService.getVisibility(user!.id);
        } catch (e: any) {
            set.status = 400;
            return { message: e.message };
        }
    })
    .put('/api/presence/visibility', async ({ user, body, set }) => {
        try {
            return await PresenceService.setVisibility(user!.id, body.appearOffline);
        } catch (e: any) {
            set.status = 400;
            return { message: e.message };
        }
    }, { body: t.Object({ appearOffline: t.Boolean() }) })
    .post('/api/bots/presence', async ({ user, body, set }) => {
        try {
            return await PresenceService.updateBot(user!.id, body);
        } catch (e: any) {
            set.status = 400;
            return { message: e.message };
        }
    }, { body: presenceBody })
    .post('/api/admin/test-bot', async ({ user, set }) => {
        if (!user!.isAdmin) {
            set.status = 403;
            return { message: 'Admin access required' };
        }
        try {
            return await TestBotService.ensureForUser(user!.id);
        } catch (e: any) {
            set.status = 500;
            return { message: e.message };
        }
    });
