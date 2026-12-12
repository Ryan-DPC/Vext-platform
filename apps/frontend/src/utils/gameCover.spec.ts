import { describe, it, expect } from 'vitest'
import { coverPlaceholder, isCoverPlaceholder, wrapTitle } from './gameCover'

const decodeSvg = (uri: string) => decodeURIComponent(uri.slice(uri.indexOf(',') + 1))

describe('gameCover', () => {
  it('generates a deterministic SVG placeholder containing the game name', () => {
    const first = coverPlaceholder('Call of Duty®: Black Ops')
    expect(first).toBe(coverPlaceholder('Call of Duty®: Black Ops'))
    expect(isCoverPlaceholder(first)).toBe(true)
    const svg = decodeSvg(first)
    expect(svg).toContain('Black Ops')
    expect(svg).not.toContain('®')
  })

  it('escapes XML special characters and CSS-breaking parentheses', () => {
    const uri = coverPlaceholder('Tom & Jerry <Deluxe> (2024)')
    expect(uri).not.toMatch(/[()]/)
    const svg = decodeSvg(uri)
    expect(svg).toContain('Tom &amp; Jerry')
    expect(svg).toContain('&lt;Deluxe&gt;')
  })

  it('uses a different palette for different games', () => {
    expect(coverPlaceholder('ARK: Survival Evolved')).not.toBe(coverPlaceholder('Assetto Corsa'))
  })

  it('wraps long titles and truncates beyond the line limit', () => {
    expect(wrapTitle('Call of Duty: Modern Warfare')).toEqual(['Call of Duty:', 'Modern Warfare'])
    const lines = wrapTitle('A very long game title that never seems to end at all really', 16, 2)
    expect(lines).toHaveLength(2)
    expect(lines[1]?.endsWith('…')).toBe(true)
  })

  it('falls back to a generic label for empty names', () => {
    expect(decodeSvg(coverPlaceholder(''))).toContain('Unknown game')
  })
})
