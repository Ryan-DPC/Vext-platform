import axios from 'axios'

const ACCESS_KEY = 'token'
const REFRESH_KEY = 'refreshToken'
/** Renew the access token when it has less than this left, so requests never start with a dying token. */
const RENEW_MARGIN_SECONDS = 60

export interface SessionPayload {
    token: string
    refreshToken?: string
}

function storageFor(remember: boolean): Storage {
    return remember ? localStorage : sessionStorage
}

/** Storage that currently holds the session (localStorage when the user chose "remember me"). */
function activeStorage(): Storage | null {
    if (localStorage.getItem(ACCESS_KEY)) return localStorage
    if (sessionStorage.getItem(ACCESS_KEY)) return sessionStorage
    return null
}

export function getAccessToken(): string | null {
    return localStorage.getItem(ACCESS_KEY) || sessionStorage.getItem(ACCESS_KEY)
}

export function getRefreshToken(): string | null {
    return localStorage.getItem(REFRESH_KEY) || sessionStorage.getItem(REFRESH_KEY)
}

export function saveSession(session: SessionPayload, remember: boolean): void {
    clearSession()
    const storage = storageFor(remember)
    storage.setItem(ACCESS_KEY, session.token)
    if (session.refreshToken) storage.setItem(REFRESH_KEY, session.refreshToken)
}

/** Replaces the tokens after a refresh, keeping the storage the user chose at sign-in. */
function replaceSession(session: Required<SessionPayload>): void {
    const storage = activeStorage() ?? sessionStorage
    storage.setItem(ACCESS_KEY, session.token)
    storage.setItem(REFRESH_KEY, session.refreshToken)
}

export function clearSession(): void {
    for (const storage of [localStorage, sessionStorage]) {
        storage.removeItem(ACCESS_KEY)
        storage.removeItem(REFRESH_KEY)
    }
}

/** Seconds left before the token expires (null when the token cannot be read). */
export function secondsUntilExpiry(token: string, nowMs: number = Date.now()): number | null {
    try {
        const payload = JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')))
        return typeof payload.exp === 'number' ? payload.exp - Math.floor(nowMs / 1000) : null
    } catch {
        return null
    }
}

// Dedicated client, created on first use: refresh calls must not go through the app interceptors (no loop on 401).
let refreshClientInstance: ReturnType<typeof axios.create> | null = null
const refreshClient = () => (refreshClientInstance ??= axios.create())
let inflightRefresh: Promise<string | null> | null = null

/**
 * Exchanges the refresh token for a new pair. Parallel callers share one request, because the
 * server treats a second use of the same refresh token as theft and ends the session.
 */
export function refreshAccessToken(): Promise<string | null> {
    if (inflightRefresh) return inflightRefresh
    const refreshToken = getRefreshToken()
    if (!refreshToken) return Promise.resolve(null)

    inflightRefresh = refreshClient()
        .post(`${axios.defaults.baseURL}/auth/refresh`, { refreshToken })
        .then((res) => {
            const { token, refreshToken: next } = res.data ?? {}
            if (!token || !next) return null
            replaceSession({ token, refreshToken: next })
            return token as string
        })
        .catch(() => null)
        .finally(() => {
            inflightRefresh = null
        })
    return inflightRefresh
}

/** Current access token, renewed first if it is about to expire. */
export async function getFreshAccessToken(): Promise<string | null> {
    const token = getAccessToken()
    if (!token) return null
    const left = secondsUntilExpiry(token)
    if (left !== null && left > RENEW_MARGIN_SECONDS) return token
    return (await refreshAccessToken()) ?? (left !== null && left > 0 ? token : null)
}

/** Ends this device's session on the server (best effort) and clears local tokens. */
export async function endSession(): Promise<void> {
    const refreshToken = getRefreshToken()
    clearSession()
    if (refreshToken) {
        try {
            await refreshClient().post(`${axios.defaults.baseURL}/auth/logout`, { refreshToken })
        } catch {
            // The session expires on its own if the server cannot be reached.
        }
    }
}

/** Short-lived token handed to a game executable: it cannot reach wallet or account routes. */
export async function requestGameToken(): Promise<string | null> {
    try {
        const res = await axios.post('/auth/game-token')
        return typeof res.data?.token === 'string' ? res.data.token : null
    } catch {
        return null
    }
}
