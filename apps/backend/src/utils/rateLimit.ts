/**
 * In-memory sliding-window rate limiter for a single backend process.
 * Used as the fallback of allowShared when Redis is unavailable.
 */
const hits = new Map<string, number[]>();

/** Client IP: Caddy sets it in x-forwarded-for. */
export function clientIp(headers: Record<string, string | undefined>): string {
    const fwd = headers['x-forwarded-for'];
    if (fwd) return fwd.split(',')[0]!.trim();
    return headers['x-real-ip'] || 'unknown';
}

/** Returns true when the request is allowed, false once the limit is reached (this process only). */
export function allow(key: string, max: number, windowMs: number): boolean {
    const now = Date.now();
    const recent = (hits.get(key) || []).filter(t => now - t < windowMs);
    if (recent.length >= max) {
        hits.set(key, recent);
        return false;
    }
    recent.push(now);
    hits.set(key, recent);
    return true;
}

// Periodic cleanup so the map does not grow forever
setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) {
        const recent = v.filter(t => now - t < 60 * 60 * 1000);
        if (recent.length === 0) hits.delete(k);
        else hits.set(k, recent);
    }
}, 10 * 60 * 1000).unref?.();

/** Minimal counter store used by allowShared; implemented by the Redis service. */
export interface WindowCounter {
    incrementWindow(key: string, windowMs: number): Promise<number | null>;
}

const REDIS_TIMEOUT_MS = 250;
let sharedCounter: WindowCounter | null = null;

/** Sets the store shared by every backend instance (Redis in production). */
export function setSharedRateLimitStore(counter: WindowCounter | null): void {
    sharedCounter = counter;
}

/**
 * Rate limit shared across instances and restarts (fixed window in Redis).
 * Falls back to the in-memory limiter when Redis is unavailable or slow, so login never blocks on it.
 */
export async function allowShared(key: string, max: number, windowMs: number): Promise<boolean> {
    if (sharedCounter) {
        try {
            const count = await Promise.race([
                sharedCounter.incrementWindow(`ratelimit:${key}`, windowMs),
                new Promise<null>((resolve) => setTimeout(() => resolve(null), REDIS_TIMEOUT_MS))
            ]);
            if (count !== null) return count <= max;
        } catch {
            // Redis error: use the local limiter below.
        }
    }
    return allow(key, max, windowMs);
}
