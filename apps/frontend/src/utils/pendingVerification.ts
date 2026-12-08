// Hands the "wait for the e-mail link" secrets from Login/Register to the verify screen
// without putting them in the URL (history, referrers).

export interface PendingVerification {
    email: string
    verificationId?: string
    pollSecret?: string
    remember?: boolean
}

const KEY = 'vext.pendingVerification'

export function savePendingVerification(value: PendingVerification): void {
    try {
        sessionStorage.setItem(KEY, JSON.stringify(value))
    } catch {
        // Storage unavailable: the verify screen falls back to "confirm, then sign in again".
    }
}

export function loadPendingVerification(email: string): PendingVerification | null {
    try {
        const raw = sessionStorage.getItem(KEY)
        if (!raw) return null
        const parsed = JSON.parse(raw) as PendingVerification
        return parsed && parsed.email?.toLowerCase() === email.toLowerCase() ? parsed : null
    } catch {
        return null
    }
}

export function clearPendingVerification(): void {
    try {
        sessionStorage.removeItem(KEY)
    } catch {
        // ignore
    }
}
