import { beforeAll, describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';

const SECRET = 'test-secret-'.padEnd(40, 'x');
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function signTestToken(payload: { id: string; username: string; isAdmin?: boolean }) {
    const headerAndBody = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`;
    return `${headerAndBody}.${createHmac('sha256', SECRET).update(headerAndBody).digest('base64url')}`;
}

let createQrAuthRoutes: any;
let InMemoryQrAuthStore: any;
let QrAuthService: any;

beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    ({ createQrAuthRoutes } = await import('./qr-auth.routes'));
    ({ InMemoryQrAuthStore, QrAuthService } = await import('./qr-auth.service'));
});

const USER_1_ID = '507f1f77bcf86cd799439011';
const USER_2_ID = '507f1f77bcf86cd799439022';

const fakeUsers: Record<string, any> = {
    [USER_1_ID]: {
        _id: USER_1_ID,
        id: USER_1_ID,
        username: 'Ryan#0001',
        email: 'ryan@vext.io',
        password: '$2b$10$hashedpasswordneverexpose',
        isAdmin: false,
        is_verified: true,
        elo: 1650
    },
    [USER_2_ID]: {
        _id: USER_2_ID,
        id: USER_2_ID,
        username: 'Mateo#0002',
        email: 'mateo@vext.io',
        password: '$2b$10$anotherhashedpassword',
        isAdmin: false,
        is_verified: true,
        elo: 1520
    }
};

function makeHarness(initialNow = 1_700_000_000_000) {
    let currentNow = initialNow;
    const store = new InMemoryQrAuthStore();
    const service = new QrAuthService(store, () => new Date(currentNow));
    const app = createQrAuthRoutes({
        service,
        findUserById: async (userId: string) => fakeUsers[userId] ?? null
    });
    return {
        app,
        advanceMs(ms: number) {
            currentNow += ms;
        }
    };
}

let ipCounter = 1;
async function callApi(
    app: any,
    method: string,
    path: string,
    opts: { token?: string; body?: unknown; ip?: string } = {}
) {
    const ip = opts.ip ?? `10.0.0.${ipCounter++}`;
    const res = await app.handle(
        new Request(`http://localhost/api/auth/qr${path}`, {
            method,
            headers: {
                'Content-Type': 'application/json',
                'x-forwarded-for': ip,
                ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {})
            },
            body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(opts.body ?? {})
        })
    );
    const data = await res.json();
    return { status: res.status, data };
}

describe('QR & 3-3 Quick Auth API', () => {
    test('happy path: QR scan -> inspect -> approve -> single-use poll returns JWT without password', async () => {
        const { app } = makeHarness();
        const mobileToken = signTestToken({ id: USER_1_ID, username: 'Ryan#0001' });

        // 1. Desktop creates session
        const created = await callApi(app, 'POST', '/session', {
            body: { deviceName: 'VEXT Launcher', platform: 'Windows' }
        });
        expect(created.status).toBe(200);
        expect(created.data.success).toBe(true);
        expect(created.data.challengeId).toBeString();
        expect(created.data.pollSecret).toBeString();
        expect(created.data.pairingCode).toMatch(/^\d{6}$/);
        expect(created.data.formattedCode).toMatch(/^\d{3} - \d{3}$/);
        expect(created.data.qrPayload).toBe(`vext://qr-login?c=${created.data.challengeId}`);

        // 2. Poll before scan -> pending
        const poll1 = await callApi(app, 'POST', '/poll', {
            body: { challengeId: created.data.challengeId, pollSecret: created.data.pollSecret }
        });
        expect(poll1.status).toBe(200);
        expect(poll1.data.status).toBe('pending');

        // 3. Mobile inspects QR
        const inspected = await callApi(app, 'POST', '/inspect', {
            token: mobileToken,
            body: { challengeId: created.data.challengeId }
        });
        expect(inspected.status).toBe(200);
        expect(inspected.data.session.deviceName).toBe('VEXT Launcher');
        expect(inspected.data.session.platform).toBe('Windows');

        // 4. Poll after scan -> scanned
        const poll2 = await callApi(app, 'POST', '/poll', {
            body: { challengeId: created.data.challengeId, pollSecret: created.data.pollSecret }
        });
        expect(poll2.status).toBe(200);
        expect(poll2.data.status).toBe('scanned');

        // 5. Mobile approves
        const approved = await callApi(app, 'POST', '/approve', {
            token: mobileToken,
            body: { challengeId: created.data.challengeId }
        });
        expect(approved.status).toBe(200);
        expect(approved.data.status).toBe('approved');

        // 6. Poll receives token and sanitized user
        const poll3 = await callApi(app, 'POST', '/poll', {
            body: { challengeId: created.data.challengeId, pollSecret: created.data.pollSecret }
        });
        expect(poll3.status).toBe(200);
        expect(poll3.data.status).toBe('approved');
        expect(poll3.data.token).toBeString();
        expect(poll3.data.user.username).toBe('Ryan#0001');
        expect(poll3.data.user.password).toBeUndefined();

        // 7. Second poll cannot replay consumed session
        const poll4 = await callApi(app, 'POST', '/poll', {
            body: { challengeId: created.data.challengeId, pollSecret: created.data.pollSecret }
        });
        expect(poll4.status).toBe(200);
        expect(poll4.data.status).toBe('expired');
        expect(poll4.data.token).toBeUndefined();
    });

    test('pairing via desktop 3 - 3 code (with spaces/dash) allows inspect and approval', async () => {
        const { app } = makeHarness();
        const mobileToken = signTestToken({ id: USER_1_ID, username: 'Ryan#0001' });

        const created = await callApi(app, 'POST', '/session');
        expect(created.status).toBe(200);

        const inspected = await callApi(app, 'POST', '/inspect', {
            token: mobileToken,
            body: { pairingCode: created.data.formattedCode } // e.g. "482 - 915"
        });
        expect(inspected.status).toBe(200);
        expect(inspected.data.session.challengeId).toBe(created.data.challengeId);

        const approved = await callApi(app, 'POST', '/approve', {
            token: mobileToken,
            body: { challengeId: inspected.data.session.challengeId }
        });
        expect(approved.status).toBe(200);

        const polled = await callApi(app, 'POST', '/poll', {
            body: { challengeId: created.data.challengeId, pollSecret: created.data.pollSecret }
        });
        expect(polled.status).toBe(200);
        expect(polled.data.status).toBe('approved');
        expect(polled.data.token).toBeString();
    });

    test('rejection flow transitions session to rejected and blocks approval', async () => {
        const { app } = makeHarness();
        const mobileToken = signTestToken({ id: USER_1_ID, username: 'Ryan#0001' });

        const created = await callApi(app, 'POST', '/session');
        await callApi(app, 'POST', '/inspect', {
            token: mobileToken,
            body: { challengeId: created.data.challengeId }
        });

        const rejected = await callApi(app, 'POST', '/reject', {
            token: mobileToken,
            body: { challengeId: created.data.challengeId }
        });
        expect(rejected.status).toBe(200);
        expect(rejected.data.status).toBe('rejected');

        const polled = await callApi(app, 'POST', '/poll', {
            body: { challengeId: created.data.challengeId, pollSecret: created.data.pollSecret }
        });
        expect(polled.status).toBe(200);
        expect(polled.data.status).toBe('rejected');

        const lateApprove = await callApi(app, 'POST', '/approve', {
            token: mobileToken,
            body: { challengeId: created.data.challengeId }
        });
        expect(lateApprove.status).toBe(410);
    });

    test('security: enforces auth, pollSecret check, and prevents cross-user hijacking', async () => {
        const { app } = makeHarness();
        const user1Token = signTestToken({ id: USER_1_ID, username: 'Ryan#0001' });
        const user2Token = signTestToken({ id: USER_2_ID, username: 'Mateo#0002' });

        // Unauthenticated requests must fail with 401
        expect((await callApi(app, 'POST', '/inspect', { body: { challengeId: 'abc' } })).status).toBe(401);
        expect((await callApi(app, 'POST', '/approve', { body: { challengeId: 'abc' } })).status).toBe(401);
        expect((await callApi(app, 'POST', '/reject', { body: { challengeId: 'abc' } })).status).toBe(401);
        expect((await callApi(app, 'POST', '/quick-code')).status).toBe(401);

        const created = await callApi(app, 'POST', '/session');

        // Wrong pollSecret -> 401
        const badPoll = await callApi(app, 'POST', '/poll', {
            body: { challengeId: created.data.challengeId, pollSecret: 'wrong-secret' }
        });
        expect(badPoll.status).toBe(401);

        // User 1 scans -> User 2 cannot inspect or approve
        await callApi(app, 'POST', '/inspect', {
            token: user1Token,
            body: { challengeId: created.data.challengeId }
        });

        const hijackInspect = await callApi(app, 'POST', '/inspect', {
            token: user2Token,
            body: { challengeId: created.data.challengeId }
        });
        expect(hijackInspect.status).toBe(409);

        const hijackApprove = await callApi(app, 'POST', '/approve', {
            token: user2Token,
            body: { challengeId: created.data.challengeId }
        });
        expect(hijackApprove.status).toBe(409);
    });

    test('expiration: QR session expires after 180 seconds', async () => {
        const harness = makeHarness();
        const mobileToken = signTestToken({ id: USER_1_ID, username: 'Ryan#0001' });
        const created = await callApi(harness.app, 'POST', '/session');

        harness.advanceMs(181_000);

        const inspected = await callApi(harness.app, 'POST', '/inspect', {
            token: mobileToken,
            body: { challengeId: created.data.challengeId }
        });
        expect(inspected.status).toBe(410);

        const approved = await callApi(harness.app, 'POST', '/approve', {
            token: mobileToken,
            body: { challengeId: created.data.challengeId }
        });
        expect(approved.status).toBe(410);

        const polled = await callApi(harness.app, 'POST', '/poll', {
            body: { challengeId: created.data.challengeId, pollSecret: created.data.pollSecret }
        });
        expect(polled.status).toBe(200);
        expect(polled.data.status).toBe('expired');
    });

    test('mobile -> desktop 3 - 3 quick code: single-use redemption returns JWT without password', async () => {
        const { app } = makeHarness();
        const mobileToken = signTestToken({ id: USER_1_ID, username: 'Ryan#0001' });

        const issued = await callApi(app, 'POST', '/quick-code', { token: mobileToken });
        expect(issued.status).toBe(200);
        expect(issued.data.code).toMatch(/^\d{6}$/);
        expect(issued.data.formattedCode).toMatch(/^\d{3} - \d{3}$/);
        expect(issued.data.expiresIn).toBe(90);

        const redeemed = await callApi(app, 'POST', '/quick-code/redeem', {
            body: { code: issued.data.formattedCode }
        });
        expect(redeemed.status).toBe(200);
        expect(redeemed.data.success).toBe(true);
        expect(redeemed.data.token).toBeString();
        expect(redeemed.data.user.username).toBe('Ryan#0001');
        expect(redeemed.data.user.password).toBeUndefined();

        // Single-use: second redeem must fail
        const replay = await callApi(app, 'POST', '/quick-code/redeem', {
            body: { code: issued.data.code }
        });
        expect(replay.status).toBe(401);
    });

    test('quick code revocation, expiration (90s), and replacement invalidate prior codes', async () => {
        const harness = makeHarness();
        const mobileToken = signTestToken({ id: USER_1_ID, username: 'Ryan#0001' });

        // Replacement invalidates first code
        const code1 = await callApi(harness.app, 'POST', '/quick-code', { token: mobileToken });
        const code2 = await callApi(harness.app, 'POST', '/quick-code', { token: mobileToken });
        expect(code2.status).toBe(200);

        const redeemOld = await callApi(harness.app, 'POST', '/quick-code/redeem', {
            body: { code: code1.data.code }
        });
        expect(redeemOld.status).toBe(401);

        // Revocation invalidates active code
        const revoked = await callApi(harness.app, 'DELETE', '/quick-code', { token: mobileToken });
        expect(revoked.status).toBe(200);

        const redeemRevoked = await callApi(harness.app, 'POST', '/quick-code/redeem', {
            body: { code: code2.data.code }
        });
        expect(redeemRevoked.status).toBe(401);

        // Expiration after 90s
        const code3 = await callApi(harness.app, 'POST', '/quick-code', { token: mobileToken });
        harness.advanceMs(91_000);
        const redeemExpired = await callApi(harness.app, 'POST', '/quick-code/redeem', {
            body: { code: code3.data.code }
        });
        expect(redeemExpired.status).toBe(401);
    });
});
