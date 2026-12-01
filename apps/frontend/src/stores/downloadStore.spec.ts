import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useDownloadStore } from './downloadStore'

describe('downloadStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('ajoute les jeux en file FIFO et évite les doublons', () => {
    const store = useDownloadStore()

    expect(store.enqueue({ id: 'cod-bo3', name: 'Black Ops III', platform: 'steam', appId: '311210' }, false)).toBe(true)
    expect(store.enqueue({ id: 'breachline', name: 'Breachline', platform: 'vext' }, false)).toBe(true)
    expect(store.enqueue({ id: 'cod-bo3', name: 'Black Ops III', platform: 'steam', appId: '311210' }, false)).toBe(false)

    expect(store.queue).toHaveLength(2)
    expect(store.isQueued('cod-bo3')).toBe(true)
    expect(store.queuePosition('cod-bo3')).toBe(1)
    expect(store.queuePosition('breachline')).toBe(2)
  })

  it('retire un jeu de la file et met à jour les positions', () => {
    const store = useDownloadStore()
    store.enqueue({ id: 'a', name: 'Game A', platform: 'vext' }, false)
    store.enqueue({ id: 'b', name: 'Game B', platform: 'steam', appId: '123' }, false)

    store.removeFromQueue('a')
    expect(store.isQueued('a')).toBe(false)
    expect(store.queuePosition('b')).toBe(1)
  })
})
