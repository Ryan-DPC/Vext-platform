/**
 * Dedicated Breachline servers that players can join without typing an address. Each server announces itself
 * every few seconds with its key and disappears from the list soon after it stops.
 */
export const SERVER_TTL_MS = 15_000;
/** IPv4 address or host name, and a port. */
export const SERVER_ADDRESS_PATTERN = '^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?:[1-9][0-9]{3,4}$';
const MAX_SERVERS = 100;

export interface GameServerStatus {
    /** "ip:port", identical to the address checked on join tickets. */
    address: string;
    players: number;
    maxPlayers: number;
    inMatch: boolean;
    /** Network version of the game: a client with another one cannot join. */
    protocolVersion: number;
}

const servers = new Map<string, { status: GameServerStatus; expiresAt: number }>();

/** Returns false when the list is full. */
export function announceServer(status: GameServerStatus, now = Date.now()): boolean {
    removeExpired(now);
    if (!servers.has(status.address) && servers.size >= MAX_SERVERS) return false;
    servers.set(status.address, { status, expiresAt: now + SERVER_TTL_MS });
    return true;
}

/** Best server first: free places, then the most players, so that people meet instead of spreading out. */
export function listServers(now = Date.now()): GameServerStatus[] {
    removeExpired(now);
    const isFull = (s: GameServerStatus) => Number(s.players >= s.maxPlayers);
    return [...servers.values()]
        .map((entry) => entry.status)
        .sort((a, b) => isFull(a) - isFull(b) || b.players - a.players || a.address.localeCompare(b.address));
}

export function clearServers(): void {
    servers.clear();
}

function removeExpired(now: number): void {
    for (const [address, entry] of servers) if (entry.expiresAt <= now) servers.delete(address);
}
