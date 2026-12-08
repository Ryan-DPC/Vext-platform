import { Elysia } from 'elysia';
import { stripeService } from './stripe.service';

export const stripeWebhookRoutes = new Elysia()
    .post(
        '/api/webhooks/stripe',
        async ({ body, headers, set }) => {
            const sig = headers['stripe-signature'];
            if (!sig) {
                set.status = 400;
                return { message: 'Missing stripe-signature header' };
            }

            const rawBody = typeof body === 'string' ? body : String(body ?? '');
            try {
                return await stripeService.constructAndProcessWebhook(rawBody, sig);
            } catch (err: any) {
                set.status = typeof err?.status === 'number' ? err.status : 400;
                return { message: err?.message || 'Webhook signature verification failed' };
            }
        },
        { parse: 'text' }
    );
