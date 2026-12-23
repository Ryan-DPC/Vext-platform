import { createHash, randomBytes, timingSafeEqual } from 'crypto';

/**
 * Join tickets let a Breachline dedicated server learn which Vext account is connecting without ever
 * seeing the player's token: the player asks for a ticket, hands it to the game server, and the server
 * redeems it here with its own key. A ticket is random, short-lived and works once.
 */
export const JOIN_TICKET_TTL_MS = 60_000;
export const JOIN_TICKETS_PER_USER_PER_MINUTE = 20;
export const JOIN_TICKET_PATTERN = '^[A-Za-z0-9_-]{43}$';
/** Shorter keys are treated as missing, so a placeholder can never open the redeem route. */
export const MIN_SERVER_KEY_LENGTH = 32;

export interface TicketOwner {
    userId: string;
    username: string;
    /** Address the player is connecting to: a game server refuses tickets issued for another one. */
    server: string;
}

/** Shared key store with expiry and atomic read-and-delete; implemented by the Redis service. */
export interface OneTimeStore {
    putOnce(key: string, value: string, ttlMs: number): Promise<boolean>;
    takeOnce(key: string): Promise<string | null>;
}

const MAX_LOCAL_TICKETS = 10_000;
const localTickets = new Map<string, { value: string; expiresAt: number }>();
let sharedStore: OneTimeStore | null = null;

/** Sets the store shared by every backend instance (Redis in production). */
export function setJoinTicketStore(store: OneTimeStore | null): void {
    sharedStore = store;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest();
/** Only a hash is stored: reading the store does not give usable tickets. */
const ticketKey = (ticket: string) => `breachline-ticket:${sha256(ticket).toString('hex')}`;

function putLocal(key: string, value: string, now: number): void {
    // Insertion order is expiry order, so the oldest entries come first.
    for (const [k, v] of localTickets) {
        if (v.expiresAt > now && localTickets.size < MAX_LOCAL_TICKETS) break;
        localTickets.delete(k);
    }
    localTickets.set(key, { value, expiresAt: now + JOIN_TICKET_TTL_MS });
}

export async function issueJoinTicket(owner: TicketOwner, now = Date.now()): Promise<string> {
    const ticket = randomBytes(32).toString('base64url');
    const key = ticketKey(ticket);
    const value = JSON.stringify(owner);
    const shared = sharedStore ? await sharedStore.putOnce(key, value, JOIN_TICKET_TTL_MS).catch(() => false) : false;
    if (!shared) putLocal(key, value, now);
    return ticket;
}

/** Returns the owner of a ticket and deletes it, or null when it is unknown, used or expired. */
export async function redeemJoinTicket(ticket: string, now = Date.now()): Promise<TicketOwner | null> {
    const key = ticketKey(ticket);
    const local = localTickets.get(key);
    localTickets.delete(key);
    const shared = sharedStore ? await sharedStore.takeOnce(key).catch(() => null) : null;
    const value = shared ?? (local && local.expiresAt > now ? local.value : null);
    return value ? (JSON.parse(value) as TicketOwner) : null;
}

/** Null when no usable key is configured, otherwise whether the given key matches (constant time). */
export function checkServerKey(given: string | undefined): boolean | null {
    const expected = process.env.BREACHLINE_SERVER_KEY ?? '';
    if (expected.length < MIN_SERVER_KEY_LENGTH) return null;
    return timingSafeEqual(sha256(given ?? ''), sha256(expected));
}
