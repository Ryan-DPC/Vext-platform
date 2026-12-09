import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import axios from 'axios'
import Wallet from './Wallet.vue'
import { useUserStore } from '../stores/userStore'

const mockRoute: { query: Record<string, any> } = { query: {} }

const nativeResolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions

/**
 * Pins the runtime region used by Wallet.vue to lock the display currency,
 * so assertions do not depend on the host machine (CI runs in UTC / en-US).
 */
const mockUserRegion = (timeZone: string, language: string) => {
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (
    this: Intl.DateTimeFormat
  ) {
    return { ...nativeResolvedOptions.call(this), timeZone }
  })
  vi.spyOn(window.navigator, 'language', 'get').mockReturnValue(language)
}

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return {
    ...actual,
    useRoute: () => mockRoute
  }
})

describe('Wallet.vue (Stripe v1 & v2)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mockRoute.query = {}
    vi.restoreAllMocks()
    mockUserRegion('Europe/Zurich', 'fr-CH')
    const userStore = useUserStore()
    userStore.user = {
      id: 'user-1',
      currency: 'CHF',
      balances: { chf: 120, eur: 35, usd: 0, gbp: 0 },
      wallet_frozen: false,
      stripe_payouts_enabled: false,
      stripe_onboarding_complete: false
    }
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('charge l’historique via res.data.rows et lance Stripe Checkout au dépôt', async () => {
    const getSpy = vi.spyOn(axios, 'get').mockImplementation(async (url: string) => {
      if (url === '/finance/history') {
        return {
          data: {
            rows: [
              { id: 't1', userId: 'user-1', amount: 50, currency: 'CHF', type: 'DEPOSIT', status: 'COMPLETED', createdAt: '2026-12-01T00:00:00Z' }
            ],
            count: 1
          }
        }
      }
      if (url === '/finance/stripe/config') return { data: { configured: true, currencies: ['CHF', 'EUR'] } }
      if (url === '/finance/stripe/connect/status') return { data: { connected: false, accountId: null, payoutsEnabled: false, detailsSubmitted: false } }
      if (url.startsWith('/finance/stripe/session/')) return { data: { credited: true, amount: 25, currency: 'CHF' } }
      return { data: {} }
    })

    const postSpy = vi.spyOn(axios, 'post').mockResolvedValue({
      data: { url: 'https://checkout.stripe.com/c/pay/cs_test_1', sessionId: 'cs_test_1' }
    })

    const assignSpy = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign: assignSpy } as any)

    const wrapper = mount(Wallet)
    await flushPromises()

    expect(wrapper.text()).toContain('CHF · Suisse')
    expect(wrapper.text()).toContain('153.45 CHF')
    expect(wrapper.find('.currency-select').exists()).toBe(false)

    // Sélectionne 25 CHF et clique sur Déposer via Stripe
    await wrapper.find('.quick-chip:nth-child(2)').trigger('click')
    await wrapper.find('.action-btn').trigger('click')
    await flushPromises()

    expect(postSpy).toHaveBeenCalledWith('/finance/stripe/checkout', { amount: 25, currency: 'CHF' })
    expect(assignSpy).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1')

    // Vérifie l'onglet Historique
    await wrapper.findAll('.tab-btn')[2]!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Dépôt')
    expect(wrapper.text()).toContain('+50.00 CHF')
    expect(getSpy).toHaveBeenCalledWith('/finance/history')
    wrapper.unmount()
  })

  it('verrouille la devise sur USD · International hors des régions CHF/EUR/GBP', async () => {
    mockUserRegion('America/New_York', 'en-US')
    vi.spyOn(axios, 'get').mockResolvedValue({ data: { rows: [], count: 0 } })

    const wrapper = mount(Wallet)
    await flushPromises()

    expect(wrapper.text()).toContain('USD · International')
    expect(wrapper.text()).toContain('173.40 USD')
    wrapper.unmount()
  })

  it('affiche l’onboarding Stripe Connect si payoutsEnabled=false puis le formulaire retrait si payoutsEnabled=true', async () => {
    let connectEnabled = false
    vi.spyOn(axios, 'get').mockImplementation(async (url: string) => {
      if (url === '/finance/history') return { data: { rows: [], count: 0 } }
      if (url === '/finance/stripe/config') return { data: { configured: true } }
      if (url === '/finance/stripe/connect/status') {
        return {
          data: {
            connected: connectEnabled,
            accountId: connectEnabled ? 'acct_1' : null,
            payoutsEnabled: connectEnabled,
            detailsSubmitted: connectEnabled
          }
        }
      }
      return { data: {} }
    })

    const wrapper1 = mount(Wallet)
    await flushPromises()
    await wrapper1.findAll('.tab-btn')[1]!.trigger('click')
    expect(wrapper1.text()).toContain('Configurer Stripe Connect')
    wrapper1.unmount()

    connectEnabled = true
    const wrapper2 = mount(Wallet)
    await flushPromises()
    await wrapper2.findAll('.tab-btn')[1]!.trigger('click')
    expect(wrapper2.text()).toContain('Stripe Connect vérifié')
    expect(wrapper2.text()).toContain('Retirer les fonds')
    wrapper2.unmount()
  })

  it('désactive dépôts/retraits quand le portefeuille est gelé et rafraîchit sur wallet:updated', async () => {
    const userStore = useUserStore()
    userStore.user.wallet_frozen = true

    const getSpy = vi.spyOn(axios, 'get').mockResolvedValue({ data: { rows: [], count: 0 } })
    const profileSpy = vi.spyOn(userStore, 'fetchProfile').mockResolvedValue(undefined as any)

    const wrapper = mount(Wallet)
    await flushPromises()

    expect(wrapper.find('[role="alert"]').text()).toContain('gelé')
    expect((wrapper.find('.action-btn').element as HTMLButtonElement).disabled).toBe(true)

    const historyCallsBefore = getSpy.mock.calls.filter((c) => c[0] === '/finance/history').length
    window.dispatchEvent(new CustomEvent('wallet:updated', { detail: { type: 'deposit', amount: 10, currency: 'CHF' } }))
    await flushPromises()

    expect(profileSpy).toHaveBeenCalled()
    const historyCallsAfter = getSpy.mock.calls.filter((c) => c[0] === '/finance/history').length
    expect(historyCallsAfter).toBeGreaterThan(historyCallsBefore)
    wrapper.unmount()
  })

  it('affiche la modale "Paiement reçu !" pendant 10s quand le polling Stripe confirme le crédit', async () => {
    vi.useFakeTimers()
    vi.spyOn(axios, 'get').mockImplementation(async (url: string) => {
      if (url === '/finance/history') return { data: { rows: [], count: 0 } }
      if (url === '/finance/stripe/config') return { data: { configured: true } }
      if (url === '/finance/stripe/connect/status') return { data: { connected: false, accountId: null, payoutsEnabled: false, detailsSubmitted: false } }
      if (url.startsWith('/finance/stripe/session/')) return { data: { credited: true, amount: 25, currency: 'CHF' } }
      return { data: {} }
    })
    vi.spyOn(axios, 'post').mockResolvedValue({
      data: { url: 'https://checkout.stripe.com/c/pay/cs_test_modal', sessionId: 'cs_test_modal' }
    })
    vi.stubGlobal('location', { ...window.location, assign: vi.fn() } as any)

    const wrapper = mount(Wallet)
    await flushPromises()

    await wrapper.find('.quick-chip:nth-child(2)').trigger('click')
    await wrapper.find('.action-btn').trigger('click')
    await flushPromises()

    expect(wrapper.find('.deposit-modal').exists()).toBe(true)
    expect(wrapper.text()).toContain('Paiement reçu ! +25.00 CHF')
    expect(wrapper.text()).toContain('Fermeture automatique dans 10s')

    vi.advanceTimersByTime(10000)
    await flushPromises()
    expect(wrapper.find('.deposit-modal').exists()).toBe(false)

    vi.useRealTimers()
    wrapper.unmount()
  })
})
