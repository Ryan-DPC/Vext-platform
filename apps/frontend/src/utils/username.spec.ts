import { describe, expect, it } from 'vitest'
import { displayName, splitUsername } from './username'

describe('splitUsername', () => {
  it('splits name and tag', () => {
    expect(splitUsername('VextBot#0000')).toEqual({ name: 'VextBot', tag: '#0000' })
  })

  it('keeps hashes inside the name and uses the last one as separator', () => {
    expect(splitUsername('C#Dev#AB12')).toEqual({ name: 'C#Dev', tag: '#AB12' })
  })

  it('returns an empty tag when there is none', () => {
    expect(splitUsername('legacyUser')).toEqual({ name: 'legacyUser', tag: '' })
    expect(splitUsername('trailing#')).toEqual({ name: 'trailing#', tag: '' })
    expect(splitUsername('#onlyTag')).toEqual({ name: '#onlyTag', tag: '' })
  })

  it('handles empty values', () => {
    expect(splitUsername(undefined)).toEqual({ name: '', tag: '' })
    expect(displayName(null)).toBe('')
  })
})
