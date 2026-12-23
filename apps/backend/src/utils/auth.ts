import { Elysia } from 'elysia';
import jsonwebtoken from 'jsonwebtoken';
import { JWT_SECRET } from '../config/jwt';

/** Access tokens are short-lived; clients renew them with a refresh token (see auth/session.service). */
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
/** Game tokens are handed to game executables: limited to game routes, no refresh. */
export const GAME_TOKEN_TTL_SECONDS = 12 * 60 * 60;

export type TokenScope = 'access' | 'game';

/** Identity attached to every request by authPlugin (null when the request carries no valid token). */
export interface AuthUser {
    id: string;
    username: string;
    isAdmin: boolean;
    scope: TokenScope;
}

export interface TokenSubject {
    id: string;
    username: string;
    isAdmin?: boolean;
}

/**
 * Routes a game token may call (method + path). Games read the profile and friends, report play
 * sessions and presence, and use lobbies; they never reach wallet, account or admin routes.
 */
const GAME_TOKEN_ROUTES: ReadonlyArray<{ method: string; pattern: RegExp }> = [
    { method: 'GET', pattern: /^\/api\/users\/me$/ },
    { method: 'GET', pattern: /^\/api\/friends\/list$/ },
    { method: 'GET', pattern: /^\/api\/groups\/my-groups$/ },
    { method: '*', pattern: /^\/api\/stats\/session\/(start|end)$/ },
    { method: 'POST', pattern: /^\/api\/stats\/match$/ },
    { method: 'GET', pattern: /^\/api\/stats\/[^/]+$/ },
    { method: 'GET', pattern: /^\/api\/stats\/(matches|leaderboard)\/[^/]+$/ },
    { method: '*', pattern: /^\/api\/lobby(\/.*)?$/ },
    { method: 'POST', pattern: /^\/api\/(bots\/)?presence$/ },
    { method: '*', pattern: /^\/api\/stick-arena(\/.*)?$/ },
    { method: 'POST', pattern: /^\/api\/games\/breachline\/join-ticket$/ },
    { method: 'GET', pattern: /^\/api\/games(\/.*)?$/ }
];

export function isGameTokenAllowed(method: string, path: string): boolean {
    const upper = method.toUpperCase();
    return GAME_TOKEN_ROUTES.some((route) => (route.method === '*' || route.method === upper) && route.pattern.test(path));
}

function sign(subject: TokenSubject, scope: TokenScope, ttlSeconds: number): string {
    return jsonwebtoken.sign(
        { id: subject.id, username: subject.username, isAdmin: scope === 'access' && subject.isAdmin === true, typ: scope },
        JWT_SECRET,
        { algorithm: 'HS256', expiresIn: ttlSeconds }
    );
}

export function signAccessToken(subject: TokenSubject): string {
    return sign(subject, 'access', ACCESS_TOKEN_TTL_SECONDS);
}

export function signGameToken(subject: TokenSubject): string {
    return sign(subject, 'game', GAME_TOKEN_TTL_SECONDS);
}

/** Reads the bearer token of a request, if any. */
export function bearerToken(headers: Record<string, string | undefined>): string | null {
    const header = headers['authorization'];
    if (!header || !header.startsWith('Bearer ')) return null;
    const token = header.slice(7).trim();
    return token || null;
}

/**
 * Verifies a token signed with JWT_SECRET. Tokens without an expiry or a known type
 * (issued before short-lived tokens existed) are refused.
 */
export function verifyAuthToken(token: string): AuthUser | null {
    try {
        const payload = jsonwebtoken.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
        if (!payload || typeof payload !== 'object') return null;
        const claims = payload as Record<string, unknown>;
        if (typeof claims.exp !== 'number') return null;
        if (claims.typ !== 'access' && claims.typ !== 'game') return null;
        if (!claims.id) return null;
        return {
            id: String(claims.id),
            username: String(claims.username ?? ''),
            isAdmin: claims.typ === 'access' && claims.isAdmin === true,
            scope: claims.typ
        };
    } catch {
        return null;
    }
}

/** Verifies a token and applies the game-token route restrictions for this request. */
export function authenticateRequest(token: string | null, method: string, path: string): AuthUser | null {
    if (!token) return null;
    const user = verifyAuthToken(token);
    if (!user) return null;
    if (user.scope === 'game' && !isGameTokenAllowed(method, path)) return null;
    return user;
}

/**
 * Single authentication layer for every route group: adds `user` (AuthUser | null) to the context
 * of the instance that uses it. Routes decide themselves whether a missing user is a 401.
 * Unnamed on purpose: each route group applies it, so it is never deduplicated away.
 */
export const authPlugin = new Elysia()
    .derive({ as: 'scoped' }, ({ headers, request }) => {
        const path = new URL(request.url).pathname;
        return { user: authenticateRequest(bearerToken(headers), request.method, path) };
    });
