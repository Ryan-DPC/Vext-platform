/** Maximum pause between two messages of the same sender for them to share a block. */
export const CHAT_BLOCK_GAP_MS = 5 * 60_000;

export interface ChatBlockMessage {
    id: string | number;
    is_from_me?: boolean;
    created_at?: string | Date | null;
}

export interface ChatBlock<T extends ChatBlockMessage> {
    key: string;
    mine: boolean;
    startedAt: string | Date | null;
    messages: T[];
}

function timestamp(value: string | Date | null | undefined): number | null {
    if (!value) return null;
    const time = new Date(value).getTime();
    return Number.isNaN(time) ? null : time;
}

/**
 * Groups consecutive messages of the same sender into blocks, Discord style:
 * a new block starts when the sender changes or after a pause longer than `gapMs`.
 */
export function groupChatMessages<T extends ChatBlockMessage>(
    messages: readonly T[],
    gapMs: number = CHAT_BLOCK_GAP_MS
): ChatBlock<T>[] {
    const blocks: ChatBlock<T>[] = [];
    let previousTime: number | null = null;

    for (const message of messages) {
        const mine = message.is_from_me === true;
        const time = timestamp(message.created_at);
        const last = blocks[blocks.length - 1];
        const sameSender = last !== undefined && last.mine === mine;
        const withinGap = time === null || previousTime === null || time - previousTime <= gapMs;

        if (last && sameSender && withinGap) {
            last.messages.push(message);
        } else {
            blocks.push({
                key: String(message.id),
                mine,
                startedAt: message.created_at ?? null,
                messages: [message]
            });
        }
        if (time !== null) previousTime = time;
    }

    return blocks;
}
