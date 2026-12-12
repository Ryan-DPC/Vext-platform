/**
 * Helpers for stale-while-revalidate data loading in stores: data already shown
 * stays on screen while a refresh runs in the background, and identical
 * concurrent requests share a single network call.
 */

/** True when data fetched at `fetchedAt` is younger than `ttlMs`. */
export function isFresh(fetchedAt: number, ttlMs: number, now: number = Date.now()): boolean {
  return fetchedAt > 0 && now - fetchedAt < ttlMs
}

/** Stable key for a set of request filters, ignoring empty values and key order. */
export function filterKey(filters: Record<string, unknown> = {}): string {
  return Object.keys(filters)
    .filter(key => filters[key] !== undefined && filters[key] !== null && filters[key] !== '')
    .sort()
    .map(key => `${key}=${String(filters[key])}`)
    .join('&')
}

/**
 * Shares in-flight promises by key: while a request for a key is running,
 * further calls for the same key get the same promise instead of a new request.
 */
export function createInflightDeduper() {
  const inflight = new Map<string, Promise<void>>()

  return {
    run(key: string, task: () => Promise<void>): Promise<void> {
      const existing = inflight.get(key)
      if (existing) return existing
      const promise = task().finally(() => {
        if (inflight.get(key) === promise) inflight.delete(key)
      })
      inflight.set(key, promise)
      return promise
    },
    clear() {
      inflight.clear()
    }
  }
}

/**
 * Tracks the latest request of a sequence, so a slow response from an older
 * request never overwrites the result of a newer one.
 */
export function createRequestSequence() {
  let current = 0
  return {
    next(): number {
      current += 1
      return current
    },
    isLatest(id: number): boolean {
      return id === current
    }
  }
}
