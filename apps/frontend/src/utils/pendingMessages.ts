/** Minimal shape shared by direct and group chat messages. */
export interface MergeableMessage {
    id: string | number;
    content?: string;
    created_at?: string | Date;
    image_url?: string | null;
    audio_url?: string | null;
    sticker_id?: string | null;
}

/** Clock skew tolerated between the client that queued a message and the server that saved it. */
const CLOCK_SKEW_MS = 60_000;

export function isPendingMessage(message: MergeableMessage): boolean {
    return String(message.id).startsWith('temp-');
}

function toTime(value: string | Date | undefined): number {
    const time = value ? new Date(value).getTime() : NaN;
    return Number.isFinite(time) ? time : 0;
}

/**
 * Merges a conversation reloaded from the server with the local one: the server list wins,
 * and local messages still being sent (temporary ids) are kept at the end unless the server
 * already returns them. Used after a reconnection so a reload never hides an unsent message.
 */
export function mergePendingMessages<T extends MergeableMessage>(
    fetched: T[],
    local: T[],
    isOwnMessage: (message: T) => boolean
): T[] {
    const pending = local.filter(isPendingMessage);
    if (pending.length === 0) return fetched;

    const fetchedIds = new Set(fetched.map((m) => String(m.id)));
    const candidates = fetched.filter((m) => isOwnMessage(m) && !isPendingMessage(m));
    const matched = new Set<T>();

    const stillPending = pending.filter((temp) => {
        if (fetchedIds.has(String(temp.id))) return false;
        if (temp.image_url || temp.audio_url || temp.sticker_id) return true;
        const content = (temp.content || '').trim();
        const sentAt = toTime(temp.created_at);
        const saved = candidates.find((m) =>
            !matched.has(m)
            && (m.content || '').trim() === content
            && toTime(m.created_at) >= sentAt - CLOCK_SKEW_MS
        );
        if (!saved) return true;
        matched.add(saved);
        return false;
    });

    return [...fetched, ...stillPending];
}
