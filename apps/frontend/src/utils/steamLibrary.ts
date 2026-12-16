/**
 * Cleans the Steam library shown in Vext.
 *
 * Steam grants licences for apps that are not real games for the player: playtests, demos,
 * beta-test builds, dedicated servers, soundtracks... It also grants the upgraded edition of a
 * game to owners of the original (e.g. "Little Nightmares" + "Little Nightmares Enhanced Edition"),
 * so both appear although they are the same game. Installed apps are always kept: if the player
 * installed a playtest, it is playable and must stay visible.
 */

export interface SteamLibraryEntry {
    app_id?: string | number
    name?: string
    installed?: boolean
}

const AUXILIARY_APP_PATTERN = new RegExp(
    [
        'playtest',
        'play test',
        'beta test',
        'closed beta',
        'open beta',
        'public test',
        'test server',
        'demo',
        'dedicated server',
        'soundtrack',
        'ost',
        'sdk',
        'benchmark',
        'artbook',
        'art book'
    ].map(word => `\\b${word.replace(' ', '\\s+')}\\b`).join('|'),
    'i'
)

const EDITION_SUFFIX_PATTERN = new RegExp(
    '\\s+(?:' +
        [
            'enhanced',
            'definitive',
            'complete',
            'deluxe',
            'ultimate',
            'remastered',
            'remaster',
            'redux',
            'goty',
            'game of the year',
            'anniversary',
            'legendary',
            'special',
            'gold',
            'premium',
            'royal',
            "director'?s cut"
        ].join('|') +
        ')(?:\\s+edition)?$',
    'i'
)

/** Lower-cases a title and removes trademark signs and punctuation so titles can be compared. */
export function normalizeTitle(name: string): string {
    return name
        .replace(/[™®©]/g, '')
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
}

/** Title without its edition suffix ("little nightmares enhanced edition" -> "little nightmares"), or null. */
export function baseTitleOfEdition(name: string): string | null {
    const normalized = normalizeTitle(name)
    const base = normalized.replace(EDITION_SUFFIX_PATTERN, '').trim()
    return base && base !== normalized ? base : null
}

/** True for playtests, demos, beta-test builds, servers, soundtracks and other non-game apps. */
export function isAuxiliarySteamApp(name: string): boolean {
    return AUXILIARY_APP_PATTERN.test(normalizeTitle(name))
}

/**
 * Returns the library without uninstalled auxiliary apps and without the uninstalled original
 * of a game whose upgraded edition is also owned. Order is preserved.
 */
export function cleanSteamLibrary<T extends SteamLibraryEntry>(games: T[]): T[] {
    const upgradedBaseTitles = new Set<string>()
    for (const game of games) {
        const base = baseTitleOfEdition(game.name || '')
        if (base) upgradedBaseTitles.add(base)
    }

    return games.filter(game => {
        if (game.installed) return true
        const name = game.name || ''
        if (isAuxiliarySteamApp(name)) return false
        return !upgradedBaseTitles.has(normalizeTitle(name))
    })
}
