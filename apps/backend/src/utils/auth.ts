import { Elysia } from 'elysia';
import jsonwebtoken from 'jsonwebtoken';
import { JWT_SECRET } from '../config/jwt';

/** Identity attached to every request by authPlugin (null when the request carries no valid token). */
export interface AuthUser {
    id: string;
    username: string;
    isAdmin: boolean;
}

/** Reads the bearer token of a request, if any. */
export function bearerToken(headers: Record<string, string | undefined>): string | null {
    const header = headers['authorization'];
    if (!header || !header.startsWith('Bearer ')) return null;
    const token = header.slice(7).trim();
    return token || null;
}

/** Verifies a token signed with JWT_SECRET and returns the identity it carries. */
export function verifyAuthToken(token: string): AuthUser | null {
    try {
        const payload = jsonwebtoken.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
        if (!payload || typeof payload !== 'object') return null;
        const id = (payload as any).id ?? (payload as any).userId;
        if (!id) return null;
        return {
            id: String(id),
            username: String((payload as any).username ?? ''),
            isAdmin: (payload as any).isAdmin === true
        };
    } catch {
        return null;
    }
}

/**
 * Single authentication layer for every route group: adds `user` (AuthUser | null) to the context
 * of the instance that uses it. Routes decide themselves whether a missing user is a 401.
 * Unnamed on purpose: each route group applies it, so it is never deduplicated away.
 */
export const authPlugin = new Elysia()
    .derive({ as: 'scoped' }, ({ headers }) => {
        const token = bearerToken(headers);
        return { user: token ? verifyAuthToken(token) : null };
    });
