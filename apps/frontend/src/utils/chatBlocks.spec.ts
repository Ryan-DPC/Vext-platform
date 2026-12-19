import { describe, expect, it } from 'vitest';
import { groupChatMessages } from './chatBlocks';

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 19, 12, minutes)).toISOString();

describe('groupChatMessages', () => {
    it('returns no block for an empty conversation', () => {
        expect(groupChatMessages([])).toEqual([]);
    });

    it('groups consecutive messages of the same sender', () => {
        const blocks = groupChatMessages([
            { id: 1, is_from_me: false, created_at: at(0) },
            { id: 2, is_from_me: false, created_at: at(1) },
            { id: 3, is_from_me: true, created_at: at(2) },
            { id: 4, is_from_me: false, created_at: at(3) }
        ]);
        expect(blocks.map((b) => [b.mine, b.messages.map((m) => m.id)])).toEqual([
            [false, [1, 2]],
            [true, [3]],
            [false, [4]]
        ]);
        expect(blocks[0]).toMatchObject({ key: '1', startedAt: at(0) });
    });

    it('starts a new block after a long pause from the same sender', () => {
        const blocks = groupChatMessages([
            { id: 1, is_from_me: true, created_at: at(0) },
            { id: 2, is_from_me: true, created_at: at(4) },
            { id: 3, is_from_me: true, created_at: at(20) }
        ]);
        expect(blocks.map((b) => b.messages.map((m) => m.id))).toEqual([[1, 2], [3]]);
    });

    it('keeps messages without a date in the current block', () => {
        const blocks = groupChatMessages([
            { id: 1, is_from_me: true, created_at: at(0) },
            { id: 'pending-2', is_from_me: true, created_at: null }
        ]);
        expect(blocks).toHaveLength(1);
        expect(blocks[0]?.messages).toHaveLength(2);
    });
});
