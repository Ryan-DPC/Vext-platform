import { describe, expect, it } from 'vitest'
import { baseTitleOfEdition, cleanSteamLibrary, isAuxiliarySteamApp } from './steamLibrary'

const game = (app_id: string, name: string, installed = false) => ({ app_id, name, installed })

describe('isAuxiliarySteamApp', () => {
  it.each([
    'Far Far West Playtest',
    'INAZUMA ELEVEN: Victory Road Worldwide Beta Test Demo',
    'Some Game Demo',
    'ARK Dedicated Server',
    'Hades Original Soundtrack',
    'Halo Infinite Public Test'
  ])('flags "%s"', (name) => {
    expect(isAuxiliarySteamApp(name)).toBe(true)
  })

  it.each([
    'Demon\'s Souls',
    'Democracy 4',
    'Ghost Recon Breakpoint',
    'Lost Ark',
    'Halo Infinite',
    'INAZUMA ELEVEN: Victory Road'
  ])('keeps the real game "%s"', (name) => {
    expect(isAuxiliarySteamApp(name)).toBe(false)
  })
})

describe('baseTitleOfEdition', () => {
  it('strips edition suffixes', () => {
    expect(baseTitleOfEdition('Little Nightmares Enhanced Edition')).toBe('little nightmares')
    expect(baseTitleOfEdition('Persona 5 Royal')).toBe('persona 5')
    expect(baseTitleOfEdition('The Witcher 3: Wild Hunt - Game of the Year Edition')).toBe('the witcher 3 wild hunt')
  })

  it('returns null for a title without edition', () => {
    expect(baseTitleOfEdition('Little Nightmares')).toBeNull()
  })
})

describe('cleanSteamLibrary', () => {
  it('hides uninstalled playtests and demos', () => {
    const list = [
      game('1', 'Far Far West Playtest'),
      game('2', 'INAZUMA ELEVEN: Victory Road'),
      game('3', 'INAZUMA ELEVEN: Victory Road Worldwide Beta Test Demo')
    ]
    expect(cleanSteamLibrary(list).map(g => g.app_id)).toEqual(['2'])
  })

  it('keeps an installed playtest because it is playable', () => {
    expect(cleanSteamLibrary([game('1', 'Far Far West Playtest', true)])).toHaveLength(1)
  })

  it('keeps only the upgraded edition when both are owned', () => {
    const list = [game('1', 'Little Nightmares'), game('2', 'Little Nightmares™ Enhanced Edition')]
    expect(cleanSteamLibrary(list).map(g => g.app_id)).toEqual(['2'])
  })

  it('keeps the original when it is installed', () => {
    const list = [game('1', 'Little Nightmares', true), game('2', 'Little Nightmares Enhanced Edition')]
    expect(cleanSteamLibrary(list)).toHaveLength(2)
  })

  it('keeps a game whose name only starts like another one', () => {
    const list = [game('1', 'Halo'), game('2', 'Halo Infinite')]
    expect(cleanSteamLibrary(list)).toHaveLength(2)
  })
})
