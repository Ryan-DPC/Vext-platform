import { describe, expect, test } from 'bun:test';
import { createHmac } from 'crypto';
import { authenticateRequest, signAccessToken, signGameToken, verifyAuthToken } from './auth';
import { JWT_SECRET } from '../config/jwt';

const SUBJECT = { id: '507f1f77bcf86cd799439011', username: 'player#1234', isAdmin: true };

function legacyToken(payload: object): string {
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`;
    return `${head}.${createHmac('sha256', JWT_SECRET).update(head).digest('base64url')}`;
}

describe('auth tokens', () => {
    test('access tokens carry the identity and expire', () => {
        const user = verifyAuthToken(signAccessToken(SUBJECT));
        expect(user).toEqual({ id: SUBJECT.id, username: SUBJECT.username, isAdmin: true, scope: 'access' });
    });

    test('tokens without expiry or type (issued before this change) are refused', () => {
        expect(verifyAuthToken(legacyToken({ id: SUBJECT.id, username: 'x', isAdmin: true }))).toBeNull();
        expect(verifyAuthToken(legacyToken({ id: SUBJECT.id, exp: Math.floor(Date.now() / 1000) + 60 }))).toBeNull();
    });

    test('expired tokens are refused', () => {
        expect(verifyAuthToken(legacyToken({ id: SUBJECT.id, typ: 'access', exp: Math.floor(Date.now() / 1000) - 1 }))).toBeNull();
    });

    test('game tokens never carry admin rights and only reach game routes', () => {
        const token = signGameToken(SUBJECT);
        expect(verifyAuthToken(token)?.isAdmin).toBe(false);
        expect(authenticateRequest(token, 'GET', '/api/users/me')?.scope).toBe('game');
        expect(authenticateRequest(token, 'POST', '/api/stats/session/end')).not.toBeNull();
        expect(authenticateRequest(token, 'POST', '/api/finance/withdraw')).toBeNull();
        expect(authenticateRequest(token, 'PUT', '/api/users/me')).toBeNull();
        expect(authenticateRequest(token, 'POST', '/api/auth/game-token')).toBeNull();
    });
});
