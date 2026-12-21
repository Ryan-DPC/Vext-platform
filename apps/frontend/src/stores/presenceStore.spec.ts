import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import axios from 'axios'
import { usePresenceStore } from './presenceStore'

vi.mock('axios', () => ({
    default: { get: vi.fn(), put: vi.fn() }
}))

describe('presenceStore', () => {
    beforeEach(() => {
        setActivePinia(createPinia())
        vi.mocked(axios.get).mockReset()
        vi.mocked(axios.put).mockReset()
    })

    it('loads the visibility saved on the server', async () => {
        vi.mocked(axios.get).mockResolvedValue({ data: { appearOffline: true } })
        const store = usePresenceStore()
        await store.load()
        expect(store.appearOffline).toBe(true)
        expect(store.loaded).toBe(true)
    })

    it('saves a new visibility', async () => {
        vi.mocked(axios.put).mockResolvedValue({ data: { appearOffline: true, status: 'offline' } })
        const store = usePresenceStore()
        await store.setAppearOffline(true)
        expect(axios.put).toHaveBeenCalledWith('/presence/visibility', { appearOffline: true })
        expect(store.appearOffline).toBe(true)
    })

    it('restores the previous visibility when saving fails', async () => {
        vi.mocked(axios.put).mockRejectedValue(new Error('network'))
        const store = usePresenceStore()
        await expect(store.setAppearOffline(true)).rejects.toThrow('network')
        expect(store.appearOffline).toBe(false)
        expect(store.saving).toBe(false)
    })

    it('does not call the server when nothing changes', async () => {
        const store = usePresenceStore()
        await store.setAppearOffline(false)
        expect(axios.put).not.toHaveBeenCalled()
    })
})
