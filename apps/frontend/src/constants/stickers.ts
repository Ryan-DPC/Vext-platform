/**
 * Built-in sticker pack. Artwork lives in public/stickers.
 * Keep in sync with STICKER_IDS in the backend and the mobile catalog.
 */
export const STICKERS = [
  { id: 'gg', label: 'GG' },
  { id: 'glhf', label: 'GL HF' },
  { id: 'victory', label: 'Victoire' },
  { id: 'rage', label: 'Rage' },
  { id: 'lag', label: 'Lag' },
  { id: 'noob', label: 'Noob' },
  { id: 'clutch', label: 'Clutch' },
  { id: 'afk', label: 'AFK' },
  { id: 'lol', label: 'LOL' },
  { id: 'love', label: 'Love' },
  { id: 'thumbs-up', label: 'Pouce' },
  { id: 'rip', label: 'RIP' }
] as const

export type StickerId = (typeof STICKERS)[number]['id']

const STICKER_IDS: ReadonlySet<string> = new Set(STICKERS.map((s) => s.id))

/** Returns the bundled artwork URL of a known sticker, or null for unknown ids. */
export function stickerUrl(id: string | null | undefined): string | null {
  return id && STICKER_IDS.has(id) ? `/stickers/${id}.png` : null
}

export function stickerLabel(id: string | null | undefined): string {
  return STICKERS.find((s) => s.id === id)?.label ?? 'Sticker'
}

export const QUICK_EMOJIS: readonly string[] = [
  '😀', '😂', '😅', '😍', '😎', '🥺', '😭', '😡',
  '🤯', '💀', '🔥', '✨', '🎉', '🏆', '🎮', '🕹️',
  '🎯', '⚔️', '🛡️', '💣', '👍', '👎', '👏', '🙌',
  '🙏', '💪', '❤️', '💔', '👀', '💯', '🤝', '🚀'
]
