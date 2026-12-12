import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useDelayedFlag } from './useDelayedFlag'

describe('useDelayedFlag', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('stays off when the source turns off before the delay (fast request: no skeleton flash)', async () => {
    const source = ref(true)
    const scope = effectScope()
    const flag = scope.run(() => useDelayedFlag(source, 200))!

    vi.advanceTimersByTime(150)
    source.value = false
    await nextTick()
    vi.advanceTimersByTime(500)

    expect(flag.value).toBe(false)
    scope.stop()
  })

  it('turns on once the source has stayed on for the delay (slow request)', () => {
    const source = ref(true)
    const scope = effectScope()
    const flag = scope.run(() => useDelayedFlag(source, 200))!

    vi.advanceTimersByTime(199)
    expect(flag.value).toBe(false)
    vi.advanceTimersByTime(1)
    expect(flag.value).toBe(true)
    scope.stop()
  })

  it('turns off immediately when the source turns off', async () => {
    const source = ref(true)
    const scope = effectScope()
    const flag = scope.run(() => useDelayedFlag(source, 200))!
    vi.advanceTimersByTime(300)

    source.value = false
    await nextTick()

    expect(flag.value).toBe(false)
    scope.stop()
  })

  it('cancels its pending timer when the owning scope is disposed', () => {
    const source = ref(true)
    const scope = effectScope()
    const flag = scope.run(() => useDelayedFlag(source, 200))!

    scope.stop()
    vi.advanceTimersByTime(500)

    expect(flag.value).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })
})
