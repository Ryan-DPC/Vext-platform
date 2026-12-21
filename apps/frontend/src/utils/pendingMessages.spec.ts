import { describe, expect, it } from 'vitest'
import { mergePendingMessages, type MergeableMessage } from './pendingMessages'

interface TestMessage extends MergeableMessage {
    is_from_me?: boolean
}

const isMine = (m: TestMessage) => m.is_from_me === true
const at = (seconds: number) => new Date(Date.UTC(2026, 11, 20, 20, 0, seconds)).toISOString()

describe('mergePendingMessages', () => {
    it('returns the server list when nothing is being sent', () => {
        const fetched = [{ id: '1', content: 'a', is_from_me: true, created_at: at(0) }]
        expect(mergePendingMessages(fetched, [{ id: '0', content: 'old' }], isMine)).toBe(fetched)
    })

    it('keeps a message that the server has not saved yet', () => {
        const fetched = [{ id: '1', content: 'hello', is_from_me: false, created_at: at(0) }]
        const temp = { id: 'temp-1', content: 'still sending', is_from_me: true, created_at: at(5) }
        expect(mergePendingMessages(fetched, [temp], isMine)).toEqual([...fetched, temp])
    })

    it('drops a temporary message once the server returns it', () => {
        const saved = { id: '2', content: 'hi', is_from_me: true, created_at: at(6) }
        const temp = { id: 'temp-1', content: 'hi', is_from_me: true, created_at: at(5) }
        expect(mergePendingMessages([saved], [temp], isMine)).toEqual([saved])
    })

    it('does not match a message received from the friend', () => {
        const received = { id: '2', content: 'hi', is_from_me: false, created_at: at(6) }
        const temp = { id: 'temp-1', content: 'hi', is_from_me: true, created_at: at(5) }
        expect(mergePendingMessages([received], [temp], isMine)).toEqual([received, temp])
    })

    it('matches each saved message to a single temporary one', () => {
        const saved = { id: '2', content: 'ok', is_from_me: true, created_at: at(6) }
        const first = { id: 'temp-1', content: 'ok', is_from_me: true, created_at: at(5) }
        const second = { id: 'temp-2', content: 'ok', is_from_me: true, created_at: at(7) }
        expect(mergePendingMessages([saved], [first, second], isMine)).toEqual([saved, second])
    })

    it('keeps media uploads that are still pending', () => {
        const temp = { id: 'temp-1', content: '', image_url: 'blob:x', is_from_me: true, created_at: at(5) }
        expect(mergePendingMessages([], [temp], isMine)).toEqual([temp])
    })
})
