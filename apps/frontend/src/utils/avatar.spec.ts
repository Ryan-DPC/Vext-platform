import { describe, it, expect, vi } from 'vitest'
import { avatarSrc, onAvatarError, DEFAULT_AVATAR_SRC } from './avatar'

describe('avatar helpers', () => {
  it('falls back to the bundled avatar when the user has none', () => {
    expect(avatarSrc(undefined)).toBe(DEFAULT_AVATAR_SRC)
    expect(avatarSrc(null)).toBe(DEFAULT_AVATAR_SRC)
    expect(avatarSrc('  ')).toBe(DEFAULT_AVATAR_SRC)
    expect(avatarSrc('https://cdn/a.png')).toBe('https://cdn/a.png')
  })

  it('replaces a broken avatar and stops when the placeholder itself fails', () => {
    const img = document.createElement('img')
    img.src = 'https://hoopslive.ch/vext/avatar_blue.svg'
    onAvatarError({ target: img } as unknown as Event)
    expect(img.getAttribute('src')).toBe(DEFAULT_AVATAR_SRC)

    const setter = vi.spyOn(img, 'src', 'set')
    onAvatarError({ target: img } as unknown as Event)
    expect(setter).not.toHaveBeenCalled()
  })

  it('still repairs an image element reused for another broken avatar', () => {
    const img = document.createElement('img')
    img.src = 'https://a/broken.png'
    onAvatarError({ target: img } as unknown as Event)
    img.src = 'https://b/broken.png'
    onAvatarError({ target: img } as unknown as Event)
    expect(img.getAttribute('src')).toBe(DEFAULT_AVATAR_SRC)
  })
})
