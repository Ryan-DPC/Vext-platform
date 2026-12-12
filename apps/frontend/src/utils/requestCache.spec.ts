import { describe, it, expect } from 'vitest'
import { createInflightDeduper, createRequestSequence, filterKey, isFresh } from './requestCache'

describe('requestCache', () => {
  it('isFresh compares the age of the data with the TTL', () => {
    expect(isFresh(1000, 500, 1400)).toBe(true)
    expect(isFresh(1000, 500, 1500)).toBe(false)
    expect(isFresh(0, 500, 100)).toBe(false)
  })

  it('filterKey ignores empty values and key order', () => {
    expect(filterKey({ type: 'skin', rarity: '' })).toBe('type=skin')
    expect(filterKey({ b: 2, a: 1 })).toBe(filterKey({ a: 1, b: 2 }))
    expect(filterKey({})).toBe('')
  })

  it('shares one in-flight promise per key and releases it once settled', async () => {
    const deduper = createInflightDeduper()
    let calls = 0
    let release!: () => void
    const task = () => {
      calls += 1
      return new Promise<void>(resolve => { release = resolve })
    }

    const first = deduper.run('friends', task)
    const second = deduper.run('friends', task)
    expect(second).toBe(first)
    expect(calls).toBe(1)

    release()
    await first
    await deduper.run('friends', async () => { calls += 1 })
    expect(calls).toBe(2)
  })

  it('releases the key when the task fails', async () => {
    const deduper = createInflightDeduper()
    await expect(deduper.run('k', () => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
    let ran = false
    await deduper.run('k', async () => { ran = true })
    expect(ran).toBe(true)
  })

  it('createRequestSequence only recognises the latest request', () => {
    const sequence = createRequestSequence()
    const older = sequence.next()
    const newer = sequence.next()
    expect(sequence.isLatest(older)).toBe(false)
    expect(sequence.isLatest(newer)).toBe(true)
  })
})
