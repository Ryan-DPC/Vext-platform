
import { Elysia, t } from 'elysia';
import { jwt } from '@elysiajs/jwt';
import { JWT_SECRET } from '../../config/jwt';
import { financeService } from './finance.service';
import { stripeService, isStripeConfigured, SUPPORTED_CURRENCIES } from './stripe.service';

const CURRENCIES = ['CHF', 'EUR', 'USD', 'GBP'];
const MAX_AMOUNT = 100_000;

/** Valide montant (fini, > 0, 2 décimales max), devise (liste blanche) et moyen de paiement. */
function parseMoney(body: any): { amount: number; currency: string; method: string } | { error: string } {
    const amount = Number(body?.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) {
        return { error: 'Montant invalide.' };
    }
    const currency = String(body?.currency || 'CHF').toUpperCase();
    if (!CURRENCIES.includes(currency)) {
        return { error: 'Devise non supportée.' };
    }
    const method = String(body?.method || '').slice(0, 30).replace(/[^A-Za-z0-9 _-]/g, '') || undefined as any;
    return { amount: Math.round(amount * 100) / 100, currency, method };
}

export const financeRoutes = new Elysia({ prefix: '/api/finance' })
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
    .onBeforeHandle(({ user, set }) => {
        if (!user) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
    })
    .get('/history', async ({ user, query }) => {
        const { page = '1', limit = '20' } = query as any;
        return await financeService.getTransactionHistory((user as any).id, parseInt(page), parseInt(limit));
    })
    .get('/stripe/config', () => ({
        configured: isStripeConfigured(),
        currencies: SUPPORTED_CURRENCIES
    }))
    .post('/stripe/checkout', async ({ body, user, set }) => {
        const parsed = parseMoney(body);
        if ('error' in parsed) {
            set.status = 400;
            return { message: parsed.error };
        }
        try {
            return await stripeService.createCheckoutSession((user as any).id, parsed.amount, parsed.currency);
        } catch (err: any) {
            set.status = typeof err?.status === 'number' ? err.status : 400;
            return { message: err?.message || 'Erreur Stripe Checkout' };
        }
    })
    .get('/stripe/session/:id', async ({ params, user, set }) => {
        try {
            return await stripeService.getCheckoutSessionStatus(params.id, (user as any).id);
        } catch (err: any) {
            set.status = typeof err?.status === 'number' ? err.status : 400;
            return { message: err?.message || 'Erreur vérification session Stripe' };
        }
    })
    .post('/stripe/connect/onboard', async ({ body, user, set }) => {
        try {
            const country = String((body as any)?.country || 'CH');
            return await stripeService.createConnectOnboardingLink((user as any).id, country);
        } catch (err: any) {
            set.status = typeof err?.status === 'number' ? err.status : 400;
            return { message: err?.message || 'Erreur onboarding Stripe Connect' };
        }
    })
    .get('/stripe/connect/status', async ({ user, set }) => {
        try {
            return await stripeService.syncConnectAccountStatus((user as any).id);
        } catch (err: any) {
            set.status = typeof err?.status === 'number' ? err.status : 400;
            return { message: err?.message || 'Erreur statut Stripe Connect' };
        }
    })
    .post('/stripe/connect/dashboard', async ({ user, set }) => {
        try {
            return await stripeService.createConnectDashboardLink((user as any).id);
        } catch (err: any) {
            set.status = typeof err?.status === 'number' ? err.status : 400;
            return { message: err?.message || 'Erreur lien dashboard Stripe' };
        }
    })
    .post('/deposit', async ({ body, user, set }) => {
        // Dépôt direct réservé aux admins (tests) ou ALLOW_FREE_DEPOSITS=true ; les utilisateurs passent par /stripe/checkout.
        if (!(user as any).isAdmin && process.env.ALLOW_FREE_DEPOSITS !== 'true') {
            set.status = 403;
            return { message: 'Les dépôts directs ne sont pas disponibles. Utilisez Stripe Checkout.' };
        }
        const parsed = parseMoney(body);
        if ('error' in parsed) {
            set.status = 400;
            return { message: parsed.error };
        }
        try {
            return await financeService.deposit((user as any).id, parsed.amount, parsed.currency, parsed.method);
        } catch (err: any) {
            set.status = 400;
            return { message: err.message };
        }
    })
    .post('/withdraw', async ({ body, user, set }) => {
        const parsed = parseMoney(body);
        if ('error' in parsed) {
            set.status = 400;
            return { message: parsed.error };
        }
        try {
            if (isStripeConfigured()) {
                return await stripeService.createConnectWithdrawal((user as any).id, parsed.amount, parsed.currency);
            }
            if ((user as any).isAdmin || process.env.ALLOW_FREE_DEPOSITS === 'true') {
                return await financeService.withdraw((user as any).id, parsed.amount, parsed.currency, parsed.method);
            }
            set.status = 503;
            return { message: 'Les retraits Stripe Connect ne sont pas encore configurés.' };
        } catch (err: any) {
            set.status = typeof err?.status === 'number' ? err.status : 400;
            return { message: err?.message || 'Erreur lors du retrait' };
        }
    });
