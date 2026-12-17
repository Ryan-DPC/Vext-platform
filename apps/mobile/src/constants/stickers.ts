import type { ImageSourcePropType } from 'react-native';

/**
 * Built-in sticker pack, bundled with the app.
 * Keep in sync with STICKER_IDS in the backend and the desktop catalog.
 */
export const STICKERS: ReadonlyArray<{ id: string; label: string; source: ImageSourcePropType }> = [
  { id: 'gg', label: 'GG', source: require('../../assets/stickers/gg.png') },
  { id: 'glhf', label: 'GL HF', source: require('../../assets/stickers/glhf.png') },
  { id: 'victory', label: 'Victory', source: require('../../assets/stickers/victory.png') },
  { id: 'rage', label: 'Rage', source: require('../../assets/stickers/rage.png') },
  { id: 'lag', label: 'Lag', source: require('../../assets/stickers/lag.png') },
  { id: 'noob', label: 'Noob', source: require('../../assets/stickers/noob.png') },
  { id: 'clutch', label: 'Clutch', source: require('../../assets/stickers/clutch.png') },
  { id: 'afk', label: 'AFK', source: require('../../assets/stickers/afk.png') },
  { id: 'lol', label: 'LOL', source: require('../../assets/stickers/lol.png') },
  { id: 'love', label: 'Love', source: require('../../assets/stickers/love.png') },
  { id: 'thumbs-up', label: 'Thumbs up', source: require('../../assets/stickers/thumbs-up.png') },
  { id: 'rip', label: 'RIP', source: require('../../assets/stickers/rip.png') }
];

const SOURCES = new Map(STICKERS.map((s) => [s.id, s.source]));

/** Returns the bundled artwork of a known sticker, or undefined for unknown ids. */
export function stickerSource(id: string | null | undefined): ImageSourcePropType | undefined {
  return id ? SOURCES.get(id) : undefined;
}

export const QUICK_EMOJIS: readonly string[] = [
  '😀', '😂', '😅', '😍', '😎', '🥺', '😭', '😡',
  '🤯', '💀', '🔥', '✨', '🎉', '🏆', '🎮', '🕹️',
  '🎯', '⚔️', '🛡️', '💣', '👍', '👎', '👏', '🙌',
  '🙏', '💪', '❤️', '💔', '👀', '💯', '🤝', '🚀'
];
