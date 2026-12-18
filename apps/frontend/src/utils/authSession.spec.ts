import { afterEach, describe, expect, it, vi } from 'vitest'
import axios from 'axios'
import { clearSession, getAccessToken, getFreshAccessToken, getRefreshToken, refreshAccessToken, saveSession, secondsUntilExpiry } from './authSession'

function tokenExpiringIn(seconds: number): string {
    const payload = btoa(JSON.stringify({ id: 'u1', exp: Math.floor(Date.now() / 1000) + seconds }))
    return `header.${payload}.signature`
}

afterEach(() => {
    clearSession()
    vi.restoreAllMocks()
})

describe('authSession', () => {
    it('keeps the session in the storage chosen at sign-in', () => {
        saveSession({ token: 'a', refreshToken: 'r' }, true)
        expect(localStorage.getItem('token')).toBe('a')
        expect(localStorage.getItem('refreshToken')).toBe('r')

        saveSession({ token: 'b', refreshToken: 's' }, false)
        expect(localStorage.getItem('token')).toBeNull()
        expect(getAccessToken()).toBe('b')
        expect(getRefreshToken()).toBe('s')
    })

    it('reads the remaining lifetime of a token', () => {
        expect(secondsUntilExpiry(tokenExpiringIn(600))).toBeGreaterThan(590)
        expect(secondsUntilExpiry('not-a-jwt')).toBeNull()
    })

    it('shares one refresh request between parallel callers', async () => {
        saveSession({ token: tokenExpiringIn(5), refreshToken: 'refresh-1' }, true)
        const post = vi.fn().mockResolvedValue({ data: { token: 'fresh', refreshToken: 'refresh-2' } })
        vi.spyOn(axios, 'create').mockReturnValue({ post } as any)

        const [a, b] = await Promise.all([refreshAccessToken(), refreshAccessToken()])

        expect(a).toBe('fresh')
        expect(b).toBe('fresh')
        expect(post).toHaveBeenCalledTimes(1)
        expect(localStorage.getItem('refreshToken')).toBe('refresh-2')
    })

    it('returns the current token when it is far from expiry', async () => {
        const token = tokenExpiringIn(600)
        saveSession({ token, refreshToken: 'r' }, true)
        expect(await getFreshAccessToken()).toBe(token)
    })
})
