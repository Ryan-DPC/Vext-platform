import { beforeAll, describe, expect, test } from 'bun:test';

let gamesRoutes: any;

beforeAll(async () => {
    process.env.JWT_SECRET = 'test-secret-'.padEnd(40, 'x'); // must match the other route tests
    gamesRoutes = (await import('./games.routes')).gamesRoutes;
});

const lookup = (code: string, ip: string) =>
    gamesRoutes.handle(new Request(`http://localhost/api/games/breachline/rooms/${code}`, { headers: { 'x-forwarded-for': ip } }));

describe('breachline room lookup', () => {
    test('limits code guessing per IP without blocking other players', async () => {
        for (let i = 0; i < 30; i++) expect((await lookup('ZZZZZZ', '198.51.100.1')).status).toBe(404);
        expect((await lookup('ZZZZZZ', '198.51.100.1')).status).toBe(429);
        expect((await lookup('ZZZZZZ', '198.51.100.2')).status).toBe(404);
    });
});
