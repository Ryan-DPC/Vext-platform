import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { messages } from '../i18n'

/** Reads the tab ids declared in Settings.vue so a new tab can never ship without its label. */
function settingsTabs(): string[] {
  const source = readFileSync(resolve(__dirname, 'Settings.vue'), 'utf8')
  const match = /const tabs = \[([^\]]+)\]/.exec(source)
  if (!match?.[1]) throw new Error('tabs declaration not found in Settings.vue')
  return [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1] as string)
}

describe('Settings tab labels', () => {
  const tabs = settingsTabs()

  it('finds the tabs declared in Settings.vue', () => {
    expect(tabs).toEqual(expect.arrayContaining(['Account', 'Application', 'Storage', 'Integrations']))
  })

  for (const [locale, bundle] of Object.entries(messages)) {
    it(`every tab has a translated label in ${locale}`, () => {
      const labels = (bundle as any).settings.tabs as Record<string, string>
      for (const tab of tabs) {
        expect(labels[tab], `settings.tabs.${tab} missing in ${locale}`).toBeTruthy()
      }
    })
  }
})
