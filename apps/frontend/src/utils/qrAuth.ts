export function normalizeSixDigits(raw: string): string {
    return String(raw || '').replace(/\D/g, '').slice(0, 6)
}

export function formatThreeThreeCode(raw: string): string {
    const clean = normalizeSixDigits(raw)
    if (clean.length <= 3) return clean
    return `${clean.slice(0, 3)} - ${clean.slice(3, 6)}`
}

export function detectClientPlatform(): { deviceName: string; platform: string } {
    if (typeof navigator === 'undefined') {
        return { deviceName: 'VEXT Launcher', platform: 'Desktop' }
    }

    const ua = navigator.userAgent || ''
    const isTauri = typeof window !== 'undefined' && Boolean((window as any).__TAURI_INTERNALS__ || (window as any).__TAURI__)
    let os = 'Web'

    if (/Windows/i.test(ua)) os = 'Windows'
    else if (/Macintosh|Mac OS X/i.test(ua)) os = 'macOS'
    else if (/Linux/i.test(ua)) os = 'Linux'

    return {
        deviceName: isTauri ? `VEXT Launcher (${os})` : `VEXT Web (${os})`,
        platform: isTauri ? `${os} · Tauri` : `${os} · Browser`
    }
}
