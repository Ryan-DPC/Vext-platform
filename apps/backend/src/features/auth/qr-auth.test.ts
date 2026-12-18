import { beforeAll, describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';

const SECRET = 'test-secret-'.padEnd(40, 'x');
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
function signTestToken(payload: { id: string; username: string; isAdmin?: boolean }) {
    const headerAndBody = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ typ: 'access', exp: Math.floor(Date.now() / 1000) + 3600, ...(payload as object) })}`;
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
        findUserById: async (userId: string) => fakeUsers[userId] ?? null,
        verifyPassword: async (plain: string, hash: string) => plain === 'correct-password' && hash.length > 0,
        issueSession: async (subject: { id: string }) => ({ token: `access-for-${subject.id}`, refreshToken: `refresh-for-${subject.id}`, expiresIn: 900 })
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
    const text = await res.text();
    let data: any;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data };
}

const user1Token = () => signTestToken({ id: USER_1_ID, username: 'Ryan#0001' });
const user2Token = () => signTestToken({ id: USER_2_ID, username: 'Mateo#0002' });

async function pollOnce(app: any, created: any) {
    return callApi(app, 'POST', '/poll', {
        body: { challengeId: created.data.challengeId, pollSecret: created.data.pollSecret }
    });
}

/** Desktop creates a session, the phone scans it, the desktop polls and reads the code. */
async function createAndScan(app: any, token = user1Token()) {
    const created = await callApi(app, 'POST', '/session', {
        body: { deviceName: 'VEXT Launcher', platform: 'Windows' }
    });
    const inspected = await callApi(app, 'POST', '/inspect', {
        token,
        body: { challengeId: created.data.challengeId }
    });
    const polled = await pollOnce(app, created);
    return { created, inspected, code: polled.data.verificationCode as string };
}

describe('QR Auth API', () => {
    test('desktop only gets a QR code at first: no code before the scan', async () => {
        const { app } = makeHarness();
        const created = await callApi(app, 'POST', '/session');
        expect(created.status).toBe(200);
        expect(created.data.challengeId).toBeString();
        expect(created.data.pollSecret).toBeString();
        expect(created.data.qrPayload).toBe(`vext://qr-login?c=${created.data.challengeId}`);
        expect(created.data.pairingCode).toBeUndefined();
        expect(created.data.formattedCode).toBeUndefined();

        const polled = await pollOnce(app, created);
        expect(polled.data.status).toBe('pending');
        expect(polled.data.verificationCode).toBeUndefined();
    });

    test('happy path: scan -> desktop shows code -> phone types it -> single-use JWT', async () => {
        const { app } = makeHarness();
        const { created, inspected, code } = await createAndScan(app);

        expect(inspected.status).toBe(200);
        expect(inspected.data.session.deviceName).toBe('VEXT Launcher');
        expect(inspected.data.session.attemptsLeft).toBe(5);
        // The phone must never learn the code: it has to be read on the desktop.
        expect(JSON.stringify(inspected.data)).not.toContain(code);

        const afterScan = await pollOnce(app, created);
        expect(afterScan.data.status).toBe('scanned');
        expect(afterScan.data.verificationCode).toMatch(/^\d{6}$/);
        expect(afterScan.data.formattedCode).toMatch(/^\d{3} - \d{3}$/);
        expect(afterScan.data.token).toBeUndefined();

        const approved = await callApi(app, 'POST', '/approve', {
            token: user1Token(),
            body: { challengeId: created.data.challengeId, method: 'code', code: `${code.slice(0, 3)} - ${code.slice(3)}` }
        });
        expect(approved.status).toBe(200);
        expect(approved.data.status).toBe('approved');

        const granted = await pollOnce(app, created);
        expect(granted.data.status).toBe('approved');
        expect(granted.data.token).toBeString();
        expect(granted.data.user.username).toBe('Ryan#0001');
        expect(granted.data.user.password).toBeUndefined();

        const replay = await pollOnce(app, created);
        expect(replay.data.status).toBe('expired');
        expect(replay.data.token).toBeUndefined();
    });

    test('scanning alone never grants the session, and approval without proof is refused', async () => {
        const { app } = makeHarness();
        const { created } = await createAndScan(app);

        const noMethod = await callApi(app, 'POST', '/approve', {
            token: user1Token(),
            body: { challengeId: created.data.challengeId }
        });
        expect(noMethod.status).toBe(422);

        const noCode = await callApi(app, 'POST', '/approve', {
            token: user1Token(),
            body: { challengeId: created.data.challengeId, method: 'code' }
        });
        expect(noCode.status).toBe(400);

        const fakePasskey = await callApi(app, 'POST', '/approve', {
            token: user1Token(),
            body: { challengeId: created.data.challengeId, method: 'passkey', keyId: 'abc', keySecret: 'def' }
        });
        expect(fakePasskey.status).toBe(400);

        const polled = await pollOnce(app, created);
        expect(polled.data.status).toBe('scanned');
        expect(polled.data.token).toBeUndefined();
    });

    test('approval before the QR code is scanned is refused', async () => {
        const { app } = makeHarness();
        const created = await callApi(app, 'POST', '/session');
        const approved = await callApi(app, 'POST', '/approve', {
            token: user1Token(),
            body: { challengeId: created.data.challengeId, method: 'code', code: '000000' }
        });
        expect(approved.status).toBe(409);
        expect((await pollOnce(app, created)).data.status).toBe('pending');
    });

    test('wrong codes count down and the session is cancelled after 5 attempts', async () => {
        const { app } = makeHarness();
        const { created, code } = await createAndScan(app);
        const wrong = code === '000000' ? '000001' : '000000';

        for (let i = 1; i <= 4; i++) {
            const res = await callApi(app, 'POST', '/approve', {
                token: user1Token(),
                body: { challengeId: created.data.challengeId, method: 'code', code: wrong }
            });
            expect(res.status).toBe(400);
            expect(res.data.message).toContain(`${5 - i} essai`);
        }

        const last = await callApi(app, 'POST', '/approve', {
            token: user1Token(),
            body: { challengeId: created.data.challengeId, method: 'code', code: wrong }
        });
        expect(last.status).toBe(410);

        // Even the right code is useless now.
        const tooLate = await callApi(app, 'POST', '/approve', {
            token: user1Token(),
            body: { challengeId: created.data.challengeId, method: 'code', code }
        });
        expect(tooLate.status).toBe(410);
        expect((await pollOnce(app, created)).data.status).toBe('rejected');
    });

    test('passkey: enrollment needs the password, then approves without typing the code', async () => {
        const { app } = makeHarness();

        const noAuth = await callApi(app, 'POST', '/device-keys', { body: { password: 'correct-password' } });
        expect(noAuth.status).toBe(401);

        const badPassword = await callApi(app, 'POST', '/device-keys', {
            token: user1Token(),
            body: { password: 'nope' }
        });
        expect(badPassword.status).toBe(401);

        const enrolled = await callApi(app, 'POST', '/device-keys', {
            token: user1Token(),
            body: { password: 'correct-password', label: 'iPhone de Ryan' }
        });
        expect(enrolled.status).toBe(200);
        expect(enrolled.data.keyId).toBeString();
        expect(enrolled.data.keySecret).toMatch(/^[0-9a-f]{64}$/);

        const { created } = await createAndScan(app);

        // Another user's key never works, even with the right secret.
        const { created: other } = await createAndScan(app, user2Token());
        const stolenKey = await callApi(app, 'POST', '/approve', {
            token: user2Token(),
            body: { challengeId: other.data.challengeId, method: 'passkey', keyId: enrolled.data.keyId, keySecret: enrolled.data.keySecret }
        });
        expect(stolenKey.status).toBe(400);

        const approved = await callApi(app, 'POST', '/approve', {
            token: user1Token(),
            body: { challengeId: created.data.challengeId, method: 'passkey', keyId: enrolled.data.keyId, keySecret: enrolled.data.keySecret }
        });
        expect(approved.status).toBe(200);
        expect(approved.data.method).toBe('passkey');
        expect((await pollOnce(app, created)).data.token).toBeString();

        const revoked = await callApi(app, 'DELETE', `/device-keys/${enrolled.data.keyId}`, { token: user1Token() });
        expect(revoked.status).toBe(200);

        const { created: next } = await createAndScan(app);
        const afterRevoke = await callApi(app, 'POST', '/approve', {
            token: user1Token(),
            body: { challengeId: next.data.challengeId, method: 'passkey', keyId: enrolled.data.keyId, keySecret: enrolled.data.keySecret }
        });
        expect(afterRevoke.status).toBe(400);
    });

    test('rejection flow transitions session to rejected and blocks approval', async () => {
        const { app } = makeHarness();
        const { created, code } = await createAndScan(app);

        const rejected = await callApi(app, 'POST', '/reject', {
            token: user1Token(),
            body: { challengeId: created.data.challengeId }
        });
        expect(rejected.status).toBe(200);
        expect(rejected.data.status).toBe('rejected');
        expect((await pollOnce(app, created)).data.status).toBe('rejected');

        const lateApprove = await callApi(app, 'POST', '/approve', {
            token: user1Token(),
            body: { challengeId: created.data.challengeId, method: 'code', code }
        });
        expect(lateApprove.status).toBe(410);
    });

    test('security: enforces auth, pollSecret check, and prevents cross-user hijacking', async () => {
        const { app } = makeHarness();

        expect((await callApi(app, 'POST', '/inspect', { body: { challengeId: 'abc' } })).status).toBe(401);
        expect((await callApi(app, 'POST', '/approve', { body: { challengeId: 'abc', method: 'code', code: '1' } })).status).toBe(401);
        expect((await callApi(app, 'POST', '/reject', { body: { challengeId: 'abc' } })).status).toBe(401);

        const { created, code } = await createAndScan(app);

        const badPoll = await callApi(app, 'POST', '/poll', {
            body: { challengeId: created.data.challengeId, pollSecret: 'wrong-secret' }
        });
        expect(badPoll.status).toBe(401);

        const hijackInspect = await callApi(app, 'POST', '/inspect', {
            token: user2Token(),
            body: { challengeId: created.data.challengeId }
        });
        expect(hijackInspect.status).toBe(409);

        // Even with the code read off the desktop, another account cannot take the session.
        const hijackApprove = await callApi(app, 'POST', '/approve', {
            token: user2Token(),
            body: { challengeId: created.data.challengeId, method: 'code', code }
        });
        expect(hijackApprove.status).toBe(409);

        const hijackReject = await callApi(app, 'POST', '/reject', {
            token: user2Token(),
            body: { challengeId: created.data.challengeId }
        });
        expect(hijackReject.status).toBe(409);
    });

    test('expiration: an unscanned QR code expires after 60 seconds', async () => {
        const harness = makeHarness();
        const created = await callApi(harness.app, 'POST', '/session');
        expect(created.data.expiresIn).toBe(60);

        harness.advanceMs(61_000);

        expect((await pollOnce(harness.app, created)).data.status).toBe('expired');
        const inspected = await callApi(harness.app, 'POST', '/inspect', {
            token: user1Token(),
            body: { challengeId: created.data.challengeId }
        });
        expect(inspected.status).toBe(410);
    });

    test('expiration: a scan in the last second still leaves 2 minutes to type the number', async () => {
        const harness = makeHarness();
        const created = await callApi(harness.app, 'POST', '/session');

        harness.advanceMs(59_000);
        const inspected = await callApi(harness.app, 'POST', '/inspect', {
            token: user1Token(),
            body: { challengeId: created.data.challengeId }
        });
        expect(inspected.status).toBe(200);
        const code = (await pollOnce(harness.app, created)).data.verificationCode;

        harness.advanceMs(90_000);
        const approved = await callApi(harness.app, 'POST', '/approve', {
            token: user1Token(),
            body: { challengeId: created.data.challengeId, method: 'code', code }
        });
        expect(approved.status).toBe(200);
        expect((await pollOnce(harness.app, created)).data.token).toBeString();
    });

    test('expiration: the number stops working 2 minutes after the scan', async () => {
        const harness = makeHarness();
        const { created, code } = await createAndScan(harness.app);

        harness.advanceMs(121_000);

        const approved = await callApi(harness.app, 'POST', '/approve', {
            token: user1Token(),
            body: { challengeId: created.data.challengeId, method: 'code', code }
        });
        expect(approved.status).toBe(410);
        expect((await pollOnce(harness.app, created)).data.status).toBe('expired');
    });

    test('typing a code without scanning the QR code is no longer possible', async () => {
        const { app } = makeHarness();
        const res = await callApi(app, 'POST', '/inspect', {
            token: user1Token(),
            body: { pairingCode: '123456' }
        });
        expect(res.status).toBe(422);
    });

    test('the old phone -> desktop quick code routes are gone', async () => {
        const { app } = makeHarness();
        expect((await callApi(app, 'POST', '/quick-code', { token: user1Token() })).status).toBe(404);
        expect((await callApi(app, 'POST', '/quick-code/redeem', { body: { code: '123456' } })).status).toBe(404);
    });
});
