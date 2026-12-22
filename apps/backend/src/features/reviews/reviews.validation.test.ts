import { beforeAll, describe, expect, test } from 'bun:test';
import { createHmac } from 'crypto';

/**
 * Validation of the review-posting route. A rating must be an integer in 1..5:
 * the earlier schema used the inert `{ min, max }` TypeBox keys, letting
 * non-integer ratings reach the service and skew a game's average.
 * No database is needed: every case here is rejected before any DB access.
 */
const SECRET = 'test-secret-'.padEnd(40, 'x');
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(payload: Record<string, unknown>) {
    const h = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ typ: 'access', exp: Math.floor(Date.now() / 1000) + 3600, ...(payload as object) })}`;
    return `${h}.${createHmac('sha256', SECRET).update(h).digest('base64url')}`;
}
const user = token({ id: '000000000000000000000001', username: 'u#0001', isAdmin: false });

let reviewsRoutes: any;
beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    reviewsRoutes = (await import('./reviews.routes')).reviewsRoutes;
});

const post = (body: unknown, tok: string | undefined = user) =>
    reviewsRoutes.handle(new Request('http://localhost/api/games/EtherChess/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
        body: JSON.stringify(body)
    }));

describe('review posting validation', () => {
    test('rejects out-of-range, non-integer and operator-object ratings', async () => {
        for (const rating of [0, 6, 9999, -1, 2.5, { $gt: 0 }, 'five']) {
            expect((await post({ rating, content: 'nice' })).status).toBe(422);
        }
    });

    test('rejects empty or oversized content', async () => {
        expect((await post({ rating: 4, content: '' })).status).toBe(422);
        expect((await post({ rating: 4, content: 'x'.repeat(1001) })).status).toBe(422);
    });
});
