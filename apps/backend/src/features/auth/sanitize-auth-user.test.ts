import { describe, expect, test } from 'bun:test';
import { sanitizeAuthUser } from './qr-auth.service';

describe('sanitizeAuthUser', () => {
    test('removes secrets and device data from a user document', () => {
        const safe = sanitizeAuthUser({
            _id: '507f1f77bcf86cd799439011',
            username: 'player#1234',
            email: 'player@example.com',
            password: '$2b$10$hash',
            resetPasswordToken: 'reset',
            resetPasswordExpires: new Date(),
            push_tokens: [{ token: 'ExponentPushToken[x]' }],
            socket_id: 'socket-1',
            __v: 3
        });

        expect(safe).toEqual({
            _id: '507f1f77bcf86cd799439011',
            id: '507f1f77bcf86cd799439011',
            username: 'player#1234',
            email: 'player@example.com'
        });
    });

    test('returns null for a missing user', () => {
        expect(sanitizeAuthUser(null)).toBeNull();
    });
});
