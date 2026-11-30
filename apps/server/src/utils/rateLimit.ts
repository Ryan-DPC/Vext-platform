/**
 * Limiteur de débit en mémoire (fenêtre glissante) pour les messages WebSocket.
 */
const hits = new Map<string, number[]>();

/** Retourne true si l'événement est autorisé, false si la limite est dépassée. */
export function allowWsEvent(key: string, max: number, windowMs: number, now: number = Date.now()): boolean {
    const recent = (hits.get(key) || []).filter(t => now - t < windowMs);
    if (recent.length >= max) {
        hits.set(key, recent);
        return false;
    }
    recent.push(now);
    hits.set(key, recent);
    return true;
}

/** Réinitialise l'état du rate-limiter (utile pour les tests). */
export function resetWsRateLimits(): void {
    hits.clear();
}

// Nettoyage périodique pour éviter une croissance infinie de la Map
setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) {
        const recent = v.filter(t => now - t < 10 * 60 * 1000);
        if (recent.length === 0) hits.delete(k);
        else hits.set(k, recent);
    }
}, 5 * 60 * 1000).unref?.();
