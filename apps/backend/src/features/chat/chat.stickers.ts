/**
 * Built-in sticker pack. Clients bundle the matching artwork; the server only
 * stores the identifier, so a sticker message can never reference arbitrary content.
 * Keep in sync with the frontend and mobile sticker catalogs.
 */
export const STICKER_IDS = [
    'gg',
    'glhf',
    'victory',
    'rage',
    'lag',
    'noob',
    'clutch',
    'afk',
    'lol',
    'love',
    'thumbs-up',
    'rip'
] as const;

export type StickerId = (typeof STICKER_IDS)[number];

const STICKER_SET: ReadonlySet<string> = new Set(STICKER_IDS);

export function isStickerId(value: unknown): value is StickerId {
    return typeof value === 'string' && STICKER_SET.has(value);
}
