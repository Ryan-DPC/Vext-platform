import { describe, it, expect, vi, afterEach } from 'vitest'
import axios from 'axios'
import { coverPlaceholder, isCoverPlaceholder, resolveCovers, wrapTitle } from './gameCover'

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

  describe('resolveCovers', () => {
    afterEach(() => vi.restoreAllMocks())

    it('falls back to the Steam catalog when the artwork service fails', async () => {
      const post = vi.spyOn(axios, 'post').mockImplementation(async (url: string) => {
        if (url === '/artwork/resolve') throw new Error('404')
        return { data: { 42: { poster: 'https://steam/p.jpg', header: 'https://steam/h.jpg' } } }
      })
      const result = await resolveCovers([{ key: 'steam:42', appid: 42, name: 'A' }, { key: 'epic:x', name: 'X' }])
      expect(result['steam:42']?.poster).toBe('https://steam/p.jpg')
      expect(result['epic:x']).toBeUndefined()
      expect(post).toHaveBeenCalledWith('/steam-catalog/images', { appids: [42] })
    })

    it('reports each batch as it is resolved', async () => {
      vi.spyOn(axios, 'post').mockImplementation(async (_url: string, body: any) => ({
        data: Object.fromEntries(body.items.map((i: any) => [i.key, { poster: 'p', header: null, source: 'steam' }]))
      }))
      const batches: number[] = []
      const requests = Array.from({ length: 30 }, (_, i) => ({ key: `steam:${i + 1}`, appid: i + 1, name: `G${i}` }))
      await resolveCovers(requests, (batch) => batches.push(Object.keys(batch).length))
      expect(batches).toEqual([25, 5])
    })
  })
})
