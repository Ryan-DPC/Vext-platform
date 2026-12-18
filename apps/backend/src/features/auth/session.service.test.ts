import { describe, expect, test } from 'bun:test';
import { SessionService, REFRESH_TOKEN_TTL_MS, type RefreshTokenRecord, type RefreshTokenStore } from './session.service';
import { verifyAuthToken } from '../../utils/auth';

const USER_ID = '507f1f77bcf86cd799439011';

function makeStore() {
    const records = new Map<string, RefreshTokenRecord>();
    const store: RefreshTokenStore = {
        async insert(record) { records.set(record.tokenHash, { ...record }); },
        async findByHash(hash) { const r = records.get(hash); return r ? { ...r } : null; },
        async revokeIfActive(hash) {
            const r = records.get(hash);
            if (!r || r.revokedAt) return false;
            r.revokedAt = new Date();
            return true;
        },
        async revokeFamily(familyId) {
            for (const r of records.values()) if (r.familyId === familyId && !r.revokedAt) r.revokedAt = new Date();
        },
        async revokeAllForUser(userId) {
            for (const r of records.values()) if (r.userId === userId && !r.revokedAt) r.revokedAt = new Date();
        }
    };
    return { store, records };
}

function makeService(now: () => number = Date.now) {
    const { store, records } = makeStore();
    const service = new SessionService(store, async (id) => (id === USER_ID ? { id, username: 'player#1234', isAdmin: false } : null), now);
    return { service, records };
}

describe('SessionService', () => {
    test('issues a short-lived access token and an opaque refresh token stored as a hash', async () => {
        const { service, records } = makeService();
        const session = await service.issue({ id: USER_ID, username: 'player#1234' });

        expect(verifyAuthToken(session.token)).toMatchObject({ id: USER_ID, scope: 'access' });
        expect(session.expiresIn).toBe(900);
        expect([...records.keys()]).not.toContain(session.refreshToken);
    });

    test('rotates the refresh token on each use', async () => {
        const { service } = makeService();
        const first = await service.issue({ id: USER_ID, username: 'player#1234' });
        const second = await service.refresh(first.refreshToken);

        expect(second.ok).toBe(true);
        if (second.ok) expect(second.tokens.refreshToken).not.toBe(first.refreshToken);
    });

    test('reusing a rotated refresh token revokes the whole session', async () => {
        const { service } = makeService();
        const first = await service.issue({ id: USER_ID, username: 'player#1234' });
        const second = await service.refresh(first.refreshToken);

        expect(await service.refresh(first.refreshToken)).toEqual({ ok: false, reason: 'reused' });
        if (second.ok) expect((await service.refresh(second.tokens.refreshToken)).ok).toBe(false);
    });

    test('expired and unknown refresh tokens are refused', async () => {
        let now = Date.now();
        const { service } = makeService(() => now);
        const session = await service.issue({ id: USER_ID, username: 'player#1234' });
        now += REFRESH_TOKEN_TTL_MS + 1;

        expect(await service.refresh(session.refreshToken)).toEqual({ ok: false, reason: 'expired' });
        expect(await service.refresh('not-a-real-token-at-all')).toEqual({ ok: false, reason: 'invalid' });
    });

    test('revokeAll ends every session of the user', async () => {
        const { service } = makeService();
        const a = await service.issue({ id: USER_ID, username: 'player#1234' });
        const b = await service.issue({ id: USER_ID, username: 'player#1234' });
        await service.revokeAll(USER_ID);

        expect((await service.refresh(a.refreshToken)).ok).toBe(false);
        expect((await service.refresh(b.refreshToken)).ok).toBe(false);
    });
});
