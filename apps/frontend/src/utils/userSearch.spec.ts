import { beforeEach, describe, expect, it, vi } from 'vitest'
import axios from 'axios'
import { pickSearchMatch, searchUsers } from './userSearch'

vi.mock('axios', () => ({ default: { get: vi.fn() } }))

const getMock = axios.get as unknown as ReturnType<typeof vi.fn>

describe('searchUsers', () => {
    beforeEach(() => getMock.mockReset())

    it('sends the q parameter expected by the backend', async () => {
        getMock.mockResolvedValue({ data: [] })
        await searchUsers('  admin#0001 ')
        expect(getMock).toHaveBeenCalledWith('/users/search', { params: { q: 'admin#0001' } })
    })

    it('accepts a bare array response', async () => {
        getMock.mockResolvedValue({ data: [{ id: '1', username: 'admin#0001' }] })
        expect(await searchUsers('admin')).toEqual([{ id: '1', username: 'admin#0001' }])
    })

    it('accepts a users envelope response', async () => {
        getMock.mockResolvedValue({ data: { users: [{ id: '2', username: 'bob#1234' }] } })
        expect(await searchUsers('bob')).toEqual([{ id: '2', username: 'bob#1234' }])
    })

    it('skips the request for an empty query', async () => {
        expect(await searchUsers('   ')).toEqual([])
        expect(getMock).not.toHaveBeenCalled()
    })
})

describe('pickSearchMatch', () => {
    const users = [
        { id: '1', username: 'admin#0002' },
        { id: '2', username: 'Admin#0001' }
    ]

    it('prefers the exact username ignoring case', () => {
        expect(pickSearchMatch('admin#0001', users)?.id).toBe('2')
    })

    it('returns null when a full tag has no exact match', () => {
        expect(pickSearchMatch('admin#9999', users)).toBeNull()
    })

    it('falls back to the first result without a tag', () => {
        expect(pickSearchMatch('admin', users)?.id).toBe('1')
    })
})
