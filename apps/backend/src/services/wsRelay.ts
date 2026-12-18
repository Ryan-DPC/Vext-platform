import { createHash } from 'node:crypto';
import { logger } from '../utils/logger';
import { JWT_SECRET } from '../config/jwt';

/**
 * Relay to the WebSocket server (vext-ws): the backend does not hold client sockets,
 * so it asks the WS server to publish an event on `user:<id>` topics.
 */
const WS_INTERNAL_URL = (process.env.WS_INTERNAL_URL || 'http://vext-ws:3002').replace(/\/$/, '');

/**
 * Shared secret of the relay: WS_RELAY_SECRET when set (recommended, independent from user tokens),
 * otherwise a value derived from JWT_SECRET for deployments that have not set it yet.
 */
export const internalRelaySecret = (jwtSecret: string) =>
    process.env.WS_RELAY_SECRET || createHash('sha256').update(`vext-ws-relay:${jwtSecret}`).digest('hex');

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
        logger.warn(`[wsRelay] publish failed: ${err?.message || err}`);
        return false;
    }
}
