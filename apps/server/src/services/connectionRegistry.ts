/**
 * In-memory registry of the open WebSocket connections of each user.
 *
 * A user can be connected from several clients at once (desktop launcher, mobile app…).
 * Presence must only switch to "offline" when the last of them closes, and to "online"
 * when the first one opens. The WS server runs as a single instance, so process memory
 * is the source of truth for live connections.
 */
export class ConnectionRegistry {
    private readonly connections = new Map<string, Set<string>>();

    /** Registers a connection. Returns true when it is the user's first open connection. */
    add(userId: string, connectionId: string): boolean {
        let ids = this.connections.get(userId);
        if (!ids) {
            ids = new Set();
            this.connections.set(userId, ids);
        }
        const wasEmpty = ids.size === 0;
        ids.add(connectionId);
        return wasEmpty;
    }

    /**
     * Unregisters a connection. Returns the ids of the user's connections that are still open
     * (empty when the user has no connection left).
     */
    remove(userId: string, connectionId: string): string[] {
        const ids = this.connections.get(userId);
        if (!ids) return [];
        ids.delete(connectionId);
        if (ids.size === 0) {
            this.connections.delete(userId);
            return [];
        }
        return [...ids];
    }

    /** Number of open connections of a user. */
    count(userId: string): number {
        return this.connections.get(userId)?.size ?? 0;
    }
}
