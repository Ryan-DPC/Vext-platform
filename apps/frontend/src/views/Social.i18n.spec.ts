import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { messages } from '../i18n'

function extractSocialKeys(): string[] {
  const source = readFileSync(resolve(__dirname, 'Social.vue'), 'utf8')
  const matches = [...source.matchAll(/\bt\(\s*['"](social\.[a-zA-Z0-9_.]+)['"]/g)]
  return Array.from(new Set(matches.map((m) => m[1] as string)))
}

function getNestedValue(obj: unknown, dotPath: string): unknown {
  return dotPath.split('.').reduce<unknown>((acc, part) => {
    if (acc && typeof acc === 'object' && part in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[part]
    }
    return undefined
  }, obj)
}

function collectLeafPaths(obj: Record<string, unknown>, prefix = ''): Map<string, string> {
  const out = new Map<string, string>()
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [childKey, childVal] of collectLeafPaths(v as Record<string, unknown>, path)) {
        out.set(childKey, childVal)
      }
    } else if (typeof v === 'string') {
      out.set(path, v)
    }
  }
  return out
}

function extractPlaceholders(str: string): string[] {
  return [...str.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1] as string).sort()
}

describe('Social view i18n coverage', () => {
  const usedKeys = extractSocialKeys()

  it('extracts translation keys from Social.vue', () => {
    expect(usedKeys.length).toBeGreaterThanOrEqual(40)
  })

  for (const [locale, bundle] of Object.entries(messages)) {
    it(`has non-empty translations in ${locale} for every social key used in Social.vue`, () => {
      for (const key of usedKeys) {
        const value = getNestedValue(bundle, key)
        expect(typeof value, `${key} missing in ${locale}`).toBe('string')
        expect((value as string).trim().length, `${key} empty in ${locale}`).toBeGreaterThan(0)
      }
    })
  }

  it('keeps identical social leaf keys and placeholders across all locales', () => {
    const enLeaves = collectLeafPaths((messages.English as any).social, 'social')
    for (const [locale, bundle] of Object.entries(messages)) {
      const leaves = collectLeafPaths((bundle as any).social, 'social')
      expect([...leaves.keys()].sort(), `key mismatch in ${locale}`).toEqual([...enLeaves.keys()].sort())
      for (const [k, enVal] of enLeaves.entries()) {
        expect(
          extractPlaceholders(leaves.get(k) || ''),
          `placeholder mismatch for ${k} in ${locale}`
        ).toEqual(extractPlaceholders(enVal))
      }
    }
  })
})
