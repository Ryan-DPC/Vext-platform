import axios from 'axios'

export interface CoverRequest {
  key: string
  appid?: number
  name?: string
}

export interface CoverResult {
  poster: string | null
  header: string | null
  source: string
  name?: string | null
}

const RESOLVE_BATCH_SIZE = 25
const TITLE_LINE_LENGTH = 16
const TITLE_MAX_LINES = 4
const placeholderCache = new Map<string, string>()

function hashString(value: string): number {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** Splits a title into at most TITLE_MAX_LINES lines, truncating the last one with an ellipsis. */
export function wrapTitle(title: string, lineLength = TITLE_LINE_LENGTH, maxLines = TITLE_MAX_LINES): string[] {
  const words = title.replace(/[®™©]/g, '').trim().split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (candidate.length <= lineLength || !current) {
      current = candidate.length > lineLength ? `${candidate.slice(0, lineLength - 1)}…` : candidate
    } else {
      lines.push(current)
      current = word.length > lineLength ? `${word.slice(0, lineLength - 1)}…` : word
    }
  }
  if (current) lines.push(current)
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines)
    const last = kept[maxLines - 1] ?? ''
    kept[maxLines - 1] = last.length >= lineLength ? `${last.slice(0, lineLength - 1)}…` : `${last}…`
    return kept
  }
  return lines
}

/**
 * Generates a deterministic 600x900 SVG cover showing the game name,
 * used when no artwork source has an image for the game.
 */
export function coverPlaceholder(name: string): string {
  const title = (name || 'Unknown game').trim() || 'Unknown game'
  const cached = placeholderCache.get(title)
  if (cached) return cached

  const hash = hashString(title.toLowerCase())
  const hue = hash % 360
  const accentHue = (hue + 40) % 360
  const lines = wrapTitle(title)
  const fontSize = lines.length > 3 ? 54 : 64
  const lineHeight = fontSize * 1.15
  const firstLineY = 450 - ((lines.length - 1) * lineHeight) / 2
  const text = lines
    .map((line, i) => `<tspan x="300" y="${(firstLineY + i * lineHeight).toFixed(1)}">${escapeXml(line)}</tspan>`)
    .join('')

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">`
    + `<stop offset="0" stop-color="hsl(${hue},45%,22%)"/><stop offset="1" stop-color="hsl(${accentHue},55%,9%)"/>`
    + `</linearGradient></defs>`
    + `<rect width="600" height="900" fill="url(#g)"/>`
    + `<circle cx="520" cy="120" r="260" fill="hsl(${accentHue},70%,60%)" opacity="0.08"/>`
    + `<circle cx="60" cy="820" r="200" fill="hsl(${hue},70%,60%)" opacity="0.08"/>`
    + `<text font-family="Segoe UI, Inter, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#fff" text-anchor="middle" dominant-baseline="middle">${text}</text>`
    + `<text x="300" y="850" font-family="Segoe UI, Inter, Arial, sans-serif" font-size="22" letter-spacing="8" fill="#fff" opacity="0.35" text-anchor="middle">VEXT</text>`
    + `</svg>`

  // Parentheses are escaped too, so the URI is safe inside an unquoted CSS url()
  const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg).replace(/\(/g, '%28').replace(/\)/g, '%29')}`
  placeholderCache.set(title, uri)
  return uri
}

export function isCoverPlaceholder(src: string | null | undefined): boolean {
  return !!src && src.startsWith('data:image/svg+xml')
}

/** Old catalog endpoint, used only when the artwork service is unreachable (Steam games only). */
async function resolveWithSteamCatalog(batch: CoverRequest[]): Promise<Record<string, CoverResult>> {
  const steam = batch.filter(r => r.appid)
  if (steam.length === 0) return {}
  const res = await axios.post('/steam-catalog/images', { appids: steam.map(r => r.appid) })
  const map = res.data || {}
  const out: Record<string, CoverResult> = {}
  for (const request of steam) {
    const image = map[String(request.appid)]
    if (image) out[request.key] = { poster: image.poster || null, header: image.header || null, source: 'steam-catalog' }
  }
  return out
}

/**
 * Resolves covers through the backend fallback chain (Steam, SteamGridDB), in small batches
 * so that covers appear progressively. Falls back to the Steam catalog endpoint on failure.
 */
export async function resolveCovers(
  requests: CoverRequest[],
  onBatch?: (batch: Record<string, CoverResult>) => void
): Promise<Record<string, CoverResult>> {
  const unique = [...new Map(requests.filter(r => r.key && (r.appid || r.name)).map(r => [r.key, r])).values()]
  const out: Record<string, CoverResult> = {}
  for (let i = 0; i < unique.length; i += RESOLVE_BATCH_SIZE) {
    const batch = unique.slice(i, i + RESOLVE_BATCH_SIZE)
    let resolved: Record<string, CoverResult> = {}
    try {
      const res = await axios.post('/artwork/resolve', { items: batch })
      resolved = res.data || {}
    } catch (error) {
      console.warn('Cover resolution failed, using the Steam catalog:', error)
      try {
        resolved = await resolveWithSteamCatalog(batch)
      } catch (fallbackError) {
        console.warn('Steam catalog fallback failed:', fallbackError)
      }
    }
    Object.assign(out, resolved)
    if (onBatch && Object.keys(resolved).length) onBatch(resolved)
  }
  return out
}
