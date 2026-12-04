import { describe, it, expect, beforeEach } from 'vitest'
import { getLibraries, getDefaultLibrary, addLibrary, removeLibrary, setDefaultLibrary, driveOf } from './vextLibraries'

describe('vextLibraries', () => {
  beforeEach(() => localStorage.clear())

  it("reprend l'ancien disque unique comme bibliothèque par défaut", () => {
    localStorage.setItem('vextInstallPath', 'D:\\')
    expect(getLibraries()).toEqual(['D:\\'])
    expect(getDefaultLibrary()).toBe('D:\\')
  })

  it('ajoute plusieurs disques sans doublon et change le défaut', () => {
    addLibrary('D:\\')
    addLibrary('F:\\')
    addLibrary('f:')
    expect(getLibraries()).toEqual(['D:\\', 'F:\\'])
    expect(getDefaultLibrary()).toBe('D:\\')
    setDefaultLibrary('F:\\')
    expect(getDefaultLibrary()).toBe('F:\\')
  })

  it('retirer le disque par défaut bascule sur un autre', () => {
    addLibrary('D:\\')
    addLibrary('F:\\')
    removeLibrary('D:\\')
    expect(getLibraries()).toEqual(['F:\\'])
    expect(getDefaultLibrary()).toBe('F:\\')
  })

  it('donne la lettre de lecteur', () => {
    expect(driveOf('d:\\VextLibrary')).toBe('D:\\')
    expect(driveOf('')).toBeUndefined()
  })
})
