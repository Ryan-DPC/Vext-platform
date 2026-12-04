import { createHash } from 'node:crypto';
import { logger } from '../utils/logger';
import { JWT_SECRET } from '../config/jwt';

/**
 * Relais vers le serveur WebSocket (vext-ws) : le backend n'a pas les sockets des clients,
 * il demande au serveur WS de publier un événement sur les topics `user:<id>`.
 */
const WS_INTERNAL_URL = (process.env.WS_INTERNAL_URL || 'http://vext-ws:3002').replace(/\/$/, '');

/** Secret partagé dérivé du JWT_SECRET commun aux deux services (jamais transmis en clair). */
export const internalRelaySecret = (jwtSecret: string) =>
    createHash('sha256').update(`vext-ws-relay:${jwtSecret}`).digest('hex');

export async function relayToUsers(userIds: string[], type: string, data: unknown): Promise<boolean> {
    const secret = JWT_SECRET;
    if (!secret || userIds.length === 0) return false;
    try {
        const res = await fetch(`${WS_INTERNAL_URL}/internal/publish`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-internal-secret': internalRelaySecret(secret)
            },
            body: JSON.stringify({ topics: userIds.map((id) => `user:${id}`), type, data }),
            signal: AbortSignal.timeout(3000)
        });
        return res.ok;
    } catch (err: any) {
        logger.warn(`[wsRelay] publication impossible: ${err?.message || err}`);
        return false;
    }
}
