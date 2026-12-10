import { beforeEach, describe, expect, mock, test } from 'bun:test';
import * as realDatabase from '@vext/database';
import * as realMailer from './mailer.service';

// --- In-memory stand-ins for the two Mongoose models the service touches -------------------

type Link = {
    _id: string;
    userId: string;
    email: string;
    tokenHash: string;
    pollSecretHash: string;
    expiresAt: Date;
    verifiedAt: Date | null;
    claimedAt: Date | null;
};

let links: Link[] = [];
let users: Record<string, { _id: string; username: string; email: string; is_verified: boolean }> = {};
let sentUrls: string[] = [];
let idSeq = 0;

const matches = (doc: any, filter: any) =>
    Object.entries(filter).every(([k, v]) => (v === null ? doc[k] == null : String(doc[k]) === String(v)));

const lean = <T>(value: T) => ({ lean: async () => value, select: () => ({ lean: async () => value }) });

// mock.module is process-wide in Bun: keep every real export so other test files still resolve theirs.
mock.module('@vext/database', () => ({
    ...realDatabase,
    EmailVerificationLinkModel: {
        create: async (doc: any) => {
            const link: Link = { _id: (++idSeq).toString(16).padStart(24, '0'), verifiedAt: null, claimedAt: null, ...doc, userId: String(doc.userId) };
            links.push(link);
            return link;
        },
        findOne: async (filter: any) => links.find((l) => matches(l, filter)) ?? null,
        findById: async (id: string) => links.find((l) => l._id === id) ?? null,
        updateMany: async (filter: any, update: any) => {
            links.filter((l) => matches(l, filter)).forEach((l) => Object.assign(l, update.$set));
        },
        findOneAndUpdate: async (filter: any, update: any) => {
            const l = links.find((x) => matches(x, filter));
            if (!l) return null;
            Object.assign(l, update.$set);
            return l;
        }
    },
    UserModel: {
        findById: (id: string) => lean(users[String(id)] ?? null),
        updateOne: async (filter: any, update: any) => {
            const u = users[String(filter._id)];
            if (u) Object.assign(u, update.$set);
        }
    }
}));

mock.module('./mailer.service', () => ({
    ...realMailer,
    sendVerificationLinkEmail: async (_to: string, url: string) => {
        sentUrls.push(url);
    }
}));

const svc = await import('./emailVerification.service');

const USER_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const tokenFrom = (url: string) => decodeURIComponent(new URL(url).searchParams.get('token') || '');

beforeEach(() => {
    links = [];
    sentUrls = [];
    users = { [USER_ID]: { _id: USER_ID, username: 'Ryan#0001', email: 'ryan@example.com', is_verified: false } };
});

describe('e-mail confirmation link', () => {
    test('the waiting device gets through exactly once after the link is confirmed', async () => {
        const issued = await svc.issueVerificationLink({ id: USER_ID, email: 'Ryan@Example.com', username: 'Ryan#0001' });
        expect(sentUrls).toHaveLength(1);
        expect(sentUrls[0]).toContain('/api/auth/verify-email?token=');

        expect(await svc.checkVerificationStatus(issued.verificationId, issued.pollSecret)).toEqual({ status: 'pending' });

        expect(await svc.confirmVerificationToken(tokenFrom(sentUrls[0]!))).toEqual({ status: 'verified', username: 'Ryan#0001' });
        expect(users[USER_ID]!.is_verified).toBe(true);

        expect(await svc.checkVerificationStatus(issued.verificationId, issued.pollSecret)).toEqual({ status: 'verified', userId: USER_ID });
        expect(await svc.checkVerificationStatus(issued.verificationId, issued.pollSecret)).toEqual({ status: 'claimed' });
    });

    test('a wrong poll secret or unknown id never reveals anything', async () => {
        const issued = await svc.issueVerificationLink({ id: USER_ID, email: 'ryan@example.com', username: 'Ryan#0001' });
        await svc.confirmVerificationToken(tokenFrom(sentUrls[0]!));

        expect(await svc.checkVerificationStatus(issued.verificationId, 'nope')).toEqual({ status: 'invalid' });
        expect(await svc.checkVerificationStatus('not-an-id', issued.pollSecret)).toEqual({ status: 'invalid' });
    });

    test('clicking a newer link also signs in a device waiting on an older one', async () => {
        const first = await svc.issueVerificationLink({ id: USER_ID, email: 'ryan@example.com', username: 'Ryan#0001' });
        await svc.issueVerificationLink({ id: USER_ID, email: 'ryan@example.com', username: 'Ryan#0001' });

        await svc.confirmVerificationToken(tokenFrom(sentUrls[1]!));
        expect((await svc.checkVerificationStatus(first.verificationId, first.pollSecret)).status).toBe('verified');
    });

    test('expired and unknown tokens are refused', async () => {
        await svc.issueVerificationLink({ id: USER_ID, email: 'ryan@example.com', username: 'Ryan#0001' });
        links[0]!.expiresAt = new Date(Date.now() - 1000);

        expect(await svc.confirmVerificationToken(tokenFrom(sentUrls[0]!))).toEqual({ status: 'expired' });
        expect(await svc.confirmVerificationToken('made-up')).toEqual({ status: 'invalid' });
        expect(users[USER_ID]!.is_verified).toBe(false);
    });

    test('a link for an address the account no longer uses is refused', async () => {
        await svc.issueVerificationLink({ id: USER_ID, email: 'ryan@example.com', username: 'Ryan#0001' });
        users[USER_ID]!.email = 'new@example.com';

        expect(await svc.confirmVerificationToken(tokenFrom(sentUrls[0]!))).toEqual({ status: 'invalid' });
        expect(users[USER_ID]!.is_verified).toBe(false);
    });
});
