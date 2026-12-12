/** Bundled placeholder shown when a user has no avatar or when it fails to load. */
export const DEFAULT_AVATAR_SRC = '/default-avatar.svg'

/** Returns the avatar to display for a user, falling back to the bundled placeholder. */
export function avatarSrc(url: string | null | undefined): string {
  return url && url.trim() ? url : DEFAULT_AVATAR_SRC
}

/**
 * `@error` handler for avatar images: swaps a broken URL for the placeholder,
 * so a missing file never renders as alt text, and stops if the placeholder itself fails.
 */
export function onAvatarError(event: Event): void {
  const img = event.target as HTMLImageElement | null
  if (!img || img.getAttribute('src') === DEFAULT_AVATAR_SRC) return
  img.src = DEFAULT_AVATAR_SRC
}
