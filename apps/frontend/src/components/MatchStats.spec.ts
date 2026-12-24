import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import axios from 'axios'
import MatchStats from './MatchStats.vue'
import { useUserStore } from '../stores/userStore'

const player = (position: number, username: string, wins: number, losses: number) => ({
    position, userId: `user-${position}`, username, played: wins + losses, wins, losses, draws: 0, winRate: Math.round((wins / (wins + losses)) * 100)
})

describe('MatchStats', () => {
    let record: any
    let players: any[]
    let get: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
        setActivePinia(createPinia())
        useUserStore().user = { id: 'user-2' } as any
        record = { played: 4, wins: 3, losses: 1, draws: 0, winRate: 75 }
        players = [player(1, 'Bob#0002', 9, 1), player(2, 'Ana#0001', 3, 1)]
        get = vi.spyOn(axios, 'get').mockImplementation(async (url: string) =>
            ({ data: url.startsWith('/stats/matches/') ? record : { players } }) as any)
        vi.spyOn(console, 'error').mockImplementation(() => {})
    })
    afterEach(() => vi.restoreAllMocks())

    const open = async () => {
        const wrapper = mount(MatchStats, { props: { gameKey: 'breachline-overclock' } })
        await flushPromises()
        return wrapper
    }

    it('shows the record and asks for the top 20 of this game', async () => {
        const text = (await open()).find('.record').text()
        expect(text).toContain('Victoires3')
        expect(text).toContain('Défaites1')
        expect(text).toContain('75 %')
        expect(get).toHaveBeenCalledWith('/stats/matches/breachline-overclock')
        expect(get).toHaveBeenCalledWith('/stats/leaderboard/breachline-overclock', { params: { limit: 20 } })
    })

    it('lists the players in order and marks the signed-in one', async () => {
        const rows = (await open()).findAll('tbody tr')
        expect(rows.map((row) => row.find('.username-name').text())).toEqual(['Bob', 'Ana'])
        expect(rows.map((row) => row.classes('me'))).toEqual([false, true])
    })

    it('never shows an e-mail address', async () => {
        players = [player(1, 'someone@example.test#0003', 2, 0)]
        const html = (await open()).html()
        expect(html).not.toContain('@')
        expect(html).toContain('Joueur')
    })

    it('explains what to do before the first match', async () => {
        record = { played: 0, wins: 0, losses: 0, draws: 0, winRate: 0 }
        players = []
        const wrapper = await open()
        expect(wrapper.find('.record').exists()).toBe(false)
        expect(wrapper.text()).toContain('Joue un match en ligne')
        expect(wrapper.text()).toContain('Aucun match classé')
    })

    it('says so when the server does not answer, and can try again', async () => {
        get.mockRejectedValueOnce(new Error('offline'))
        const wrapper = await open()
        expect(wrapper.find('[role="alert"]').exists()).toBe(true)
        await wrapper.find('.stats-retry').trigger('click')
        await flushPromises()
        expect(wrapper.find('.record').exists()).toBe(true)
    })
})
