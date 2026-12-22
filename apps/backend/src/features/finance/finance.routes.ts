
import { Elysia, t } from 'elysia';
import { authPlugin } from '../../utils/auth';
import { financeService } from './finance.service';
import { stripeService, isStripeConfigured, SUPPORTED_CURRENCIES } from './stripe.service';
import { BoundedString, LimitQuery, PageQuery } from '../../utils/validation';

const CURRENCIES = ['CHF', 'EUR', 'USD', 'GBP'];
const MAX_AMOUNT = 100_000;

/**
 * Types and sizes only: `parseMoney` checks the values and answers with a message the wallet displays.
 * Older launchers send the amount as a string.
 */
const moneyBody = t.Object({
    amount: t.Optional(t.Union([t.Number(), t.String({ maxLength: 32 }), t.Null()])),
    currency: t.Optional(t.String({ maxLength: 16 })),
    method: t.Optional(t.String({ maxLength: 100 }))
});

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
    .get('/stripe/return', ({ query }) => {
        const isSuccess = query?.status === 'success';
        const title = isSuccess ? 'Paiement confirmé !' : 'Paiement annulé';
        const desc = isSuccess
            ? 'Ton solde VEXT a été mis à jour. Tu peux fermer cet onglet et retourner dans le launcher.'
            : 'Aucun montant n’a été débité. Tu peux fermer cet onglet et retourner dans le launcher.';
        const accent = isSuccess ? '#00dc82' : '#f59e0b';
        const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>VEXT — ${title}</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0d0e14;color:#fff;font-family:Inter,system-ui,sans-serif}
.card{max-width:440px;padding:32px;border-radius:16px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);text-align:center;box-shadow:0 20px 60px rgba(0,0,0,0.45)}
.badge{display:inline-block;padding:6px 14px;border-radius:999px;font-size:13px;font-weight:700;background:${accent}22;color:${accent};border:1px solid ${accent}55;margin-bottom:16px}
h1{margin:0 0 10px;font-size:24px}p{margin:0;color:#9ca3af;line-height:1.5}</style></head>
<body><div class="card"><div class="badge">VEXT</div><h1>${title}</h1><p>${desc}</p><p style="margin-top:14px;font-size:12px;color:#6b7280">Cet onglet se ferme automatiquement — retour sur VEXT…</p></div><script>setTimeout(() => { window.close(); }, 1200);</script></body></html>`;
        return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    })
    .use(authPlugin)
    .onBeforeHandle(({ user, set }) => {
        if (!user) {
            set.status = 401;
            return { message: 'Unauthorized' };
        }
    })
    .get('/history', async ({ user, query }) => {
        return await financeService.getTransactionHistory((user as any).id, query.page, query.limit);
    }, {
        query: t.Object({ page: PageQuery(), limit: LimitQuery(100) })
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
    }, { body: moneyBody })
    .get('/stripe/session/:id', async ({ params, user, set }) => {
        try {
            return await stripeService.getCheckoutSessionStatus(params.id, (user as any).id);
        } catch (err: any) {
            set.status = typeof err?.status === 'number' ? err.status : 400;
            return { message: err?.message || 'Erreur vérification session Stripe' };
        }
    }, {
        params: t.Object({ id: BoundedString(255) })
    })
    .post('/stripe/connect/onboard', async ({ body, user, set }) => {
        try {
            const country = body?.country || 'CH';
            return await stripeService.createConnectOnboardingLink((user as any).id, country);
        } catch (err: any) {
            set.status = typeof err?.status === 'number' ? err.status : 400;
            return { message: err?.message || 'Erreur onboarding Stripe Connect' };
        }
    }, {
        body: t.Optional(t.Object({ country: t.Optional(t.String({ pattern: '^([A-Za-z]{2})?$' })) }))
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
    }, { body: moneyBody })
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
    }, { body: moneyBody });
