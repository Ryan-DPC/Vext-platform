<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed } from 'vue'
import { useRoute } from 'vue-router'
import { useUserStore } from '../stores/userStore'
import tauriAPI from '../tauri-adapter'
import axios from 'axios'

const route = useRoute()
const userStore = useUserStore()

const QUICK_AMOUNTS = [10, 25, 50, 100]
const CONNECT_COUNTRIES = [
  { code: 'CH', label: 'Suisse (CH)' },
  { code: 'FR', label: 'France (FR)' },
  { code: 'BE', label: 'Belgique (BE)' },
  { code: 'DE', label: 'Allemagne (DE)' },
  { code: 'LU', label: 'Luxembourg (LU)' },
  { code: 'GB', label: 'Royaume-Uni (GB)' },
  { code: 'US', label: 'États-Unis (US)' }
]

const EUROZONE_TIMEZONES = new Set([
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Brussels',
  'Europe/Luxembourg',
  'Europe/Rome',
  'Europe/Madrid',
  'Europe/Amsterdam',
  'Europe/Vienna',
  'Europe/Lisbon',
  'Europe/Dublin',
  'Europe/Helsinki',
  'Europe/Athens',
  'Europe/Bratislava',
  'Europe/Ljubljana',
  'Europe/Tallinn',
  'Europe/Riga',
  'Europe/Vilnius',
  'Europe/Malta',
  'Europe/Nicosia',
  'Europe/Zagreb'
])

const EUROZONE_LOCALES = new Set([
  'fr-FR', 'de-DE', 'fr-BE', 'nl-BE', 'fr-LU', 'de-LU',
  'it-IT', 'es-ES', 'nl-NL', 'pt-PT', 'de-AT', 'fi-FI',
  'el-GR', 'en-IE', 'sk-SK', 'sl-SI', 'et-EE', 'lv-LV', 'lt-LT', 'hr-HR'
])

const detectLockedCurrency = (): { code: 'CHF' | 'EUR' | 'GBP' | 'USD'; regionLabel: string } => {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''
  const lang = (typeof navigator !== 'undefined' ? navigator.language : '') || ''

  if (tz === 'Europe/Zurich' || /-CH$/i.test(lang)) {
    return { code: 'CHF', regionLabel: 'CHF · Suisse' }
  }
  if (EUROZONE_TIMEZONES.has(tz) || EUROZONE_LOCALES.has(lang)) {
    return { code: 'EUR', regionLabel: 'EUR · Zone Euro' }
  }
  if (tz === 'Europe/London' || /^en-GB$/i.test(lang)) {
    return { code: 'GBP', regionLabel: 'GBP · Royaume-Uni' }
  }
  return { code: 'USD', regionLabel: 'USD · International' }
}

const lockedCurrencyInfo = detectLockedCurrency()
const currency = computed(() => lockedCurrencyInfo.code)
const currencyBadgeLabel = computed(() => lockedCurrencyInfo.regionLabel)

// Standard fixed display rates relative to USD for unified balance display
const RATES_TO_USD: Record<string, number> = {
  usd: 1,
  eur: 1.08,
  chf: 1.13,
  gbp: 1.27
}

const balance = computed(() => {
  const balances = userStore.user?.balances || {}
  const targetKey = currency.value.toLowerCase()
  const targetRate = RATES_TO_USD[targetKey] || 1

  let totalUsd = 0
  for (const [cur, rawVal] of Object.entries(balances)) {
    const val = Number(rawVal || 0)
    if (val > 0) {
      const rate = RATES_TO_USD[cur.toLowerCase()] || 1
      totalUsd += val * rate
    }
  }

  return (totalUsd / targetRate).toFixed(2)
})
const walletFrozen = computed(() => Boolean(userStore.user?.wallet_frozen))

interface Transaction {
  id: string
  userId: string
  amount: number
  currency: string
  type: string
  status: string
  description?: string
  createdAt: string
}

interface ConnectStatus {
  connected: boolean
  accountId: string | null
  payoutsEnabled: boolean
  detailsSubmitted: boolean
}

const transactions = ref<Transaction[]>([])
const activeTab = ref<'deposit' | 'withdraw' | 'history'>('deposit')
const amount = ref('')
const isLoading = ref(false)
const message = ref('')
const isError = ref(false)

const stripeConfigured = ref(true)
const pendingCheckoutUrl = ref('')
const pendingSessionId = ref('')
const isPollingDeposit = ref(false)

const connectCountry = ref('CH')
const connectStatus = ref<ConnectStatus>({
  connected: Boolean(userStore.user?.stripe_account_id),
  accountId: userStore.user?.stripe_account_id || null,
  payoutsEnabled: Boolean(userStore.user?.stripe_payouts_enabled),
  detailsSubmitted: Boolean(userStore.user?.stripe_onboarding_complete)
})
const connectLoading = ref(false)
const pendingConnectUrl = ref('')

let sessionPollTimer: ReturnType<typeof setInterval> | null = null
let connectPollTimer: ReturnType<typeof setInterval> | null = null
let depositModalTimer: ReturnType<typeof setInterval> | null = null

const showDepositSuccessModal = ref(false)
const depositSuccessAmount = ref('0.00')
const depositSuccessCurrency = ref('CHF')
const depositModalCountdown = ref(10)

const closeDepositSuccessModal = () => {
  if (depositModalTimer) {
    clearInterval(depositModalTimer)
    depositModalTimer = null
  }
  showDepositSuccessModal.value = false
}

const openDepositSuccessModal = (creditedAmount: number, creditedCurrency: string) => {
  closeDepositSuccessModal()
  depositSuccessAmount.value = Number(creditedAmount || 0).toFixed(2)
  depositSuccessCurrency.value = creditedCurrency || currency.value
  depositModalCountdown.value = 10
  showDepositSuccessModal.value = true

  depositModalTimer = setInterval(() => {
    depositModalCountdown.value -= 1
    if (depositModalCountdown.value <= 0) {
      closeDepositSuccessModal()
    }
  }, 1000)
}

const isTauriEnv = () => Boolean((window as any).__TAURI_INTERNALS__ || (window as any).__TAURI__)

const stopSessionPolling = () => {
  if (sessionPollTimer) {
    clearInterval(sessionPollTimer)
    sessionPollTimer = null
  }
  isPollingDeposit.value = false
}

const stopConnectPolling = () => {
  if (connectPollTimer) {
    clearInterval(connectPollTimer)
    connectPollTimer = null
  }
}

const openStripeExternalUrl = async (url: string) => {
  if (isTauriEnv()) {
    await tauriAPI.openExternalUrl(url)
  } else {
    window.location.assign(url)
  }
}

const fetchHistory = async () => {
  try {
    const res = await axios.get('/finance/history')
    transactions.value = res.data?.rows ?? res.data?.data ?? []
  } catch (error) {
    console.error('Failed to fetch history', error)
  }
}

const fetchStripeConfig = async () => {
  try {
    const res = await axios.get('/finance/stripe/config')
    if (typeof res.data?.configured === 'boolean') {
      stripeConfigured.value = res.data.configured
    }
  } catch {
    // Compatible avec les environnements mock sans /stripe/config
  }
}

const fetchConnectStatus = async () => {
  try {
    const res = await axios.get('/finance/stripe/connect/status')
    if (res.data && typeof res.data.connected === 'boolean') {
      connectStatus.value = res.data
    }
  } catch {
    // Fallback sur les champs profil si déjà connus
  }
}

const pollCheckoutSession = (sessionId: string) => {
  stopSessionPolling()
  pendingSessionId.value = sessionId
  isPollingDeposit.value = true
  let attempts = 0

  const checkOnce = async () => {
    attempts++
    try {
      const res = await axios.get(`/finance/stripe/session/${encodeURIComponent(sessionId)}`)
      if (res.data?.credited) {
        stopSessionPolling()
        pendingCheckoutUrl.value = ''
        pendingSessionId.value = ''
        if (typeof tauriAPI?.focusMainWindow === 'function') {
          void tauriAPI.focusMainWindow().catch(() => {})
        }
        await Promise.all([userStore.fetchProfile(), fetchHistory()])
        const creditedAmount = Number(res.data.amount || 0)
        const creditedCurrency = res.data.currency || currency.value
        message.value = `Dépôt confirmé : +${creditedAmount.toFixed(2)} ${creditedCurrency}`
        isError.value = false
        amount.value = ''
        openDepositSuccessModal(creditedAmount, creditedCurrency)
        return
      }
      if (res.data?.status === 'expired') {
        stopSessionPolling()
        message.value = 'La session Stripe a expiré.'
        isError.value = true
        return
      }
    } catch {
      // Réessaye au cycle suivant
    }
    if (attempts >= 60) {
      stopSessionPolling()
    }
  }

  void checkOnce()
  sessionPollTimer = setInterval(() => void checkOnce(), 3000)
}

const handleTransaction = async () => {
  if (walletFrozen.value) {
    message.value = 'Votre portefeuille est temporairement gelé suite à un litige Stripe.'
    isError.value = true
    return
  }

  const parsedAmount = parseFloat(amount.value)
  if (!amount.value || !Number.isFinite(parsedAmount) || parsedAmount < 1) {
    message.value = 'Veuillez saisir un montant valide (minimum 1.00).'
    isError.value = true
    return
  }

  isLoading.value = true
  message.value = ''
  isError.value = false

  try {
    if (activeTab.value === 'deposit') {
      const res = await axios.post('/finance/stripe/checkout', {
        amount: parsedAmount,
        currency: currency.value
      })
      const { url, sessionId } = res.data || {}
      if (!url || !sessionId) {
        throw new Error('Lien de paiement Stripe indisponible.')
      }
      pendingCheckoutUrl.value = url
      message.value = 'Session Stripe ouverte. Finalisez le paiement dans votre navigateur...'
      isError.value = false
      pollCheckoutSession(sessionId)
      await openStripeExternalUrl(url)
    } else {
      await axios.post('/finance/withdraw', {
        amount: parsedAmount,
        currency: currency.value
      })
      await Promise.all([userStore.fetchProfile(), fetchHistory()])
      message.value = `Retrait de ${parsedAmount.toFixed(2)} ${currency.value} envoyé vers votre compte Stripe Connect.`
      amount.value = ''
      isError.value = false
    }
  } catch (error: any) {
    message.value = error.response?.data?.message || error.message || 'Échec de la transaction'
    isError.value = true
  } finally {
    isLoading.value = false
  }
}

const startConnectOnboarding = async () => {
  connectLoading.value = true
  message.value = ''
  isError.value = false
  try {
    const res = await axios.post('/finance/stripe/connect/onboard', {
      country: connectCountry.value
    })
    const url = res.data?.url
    if (!url) throw new Error('Lien Stripe Connect indisponible.')
    pendingConnectUrl.value = url
    message.value = 'Inscription Stripe Connect ouverte dans votre navigateur...'
    if (isTauriEnv()) {
      stopConnectPolling()
      let checks = 0
      connectPollTimer = setInterval(async () => {
        checks++
        await fetchConnectStatus()
        if (connectStatus.value.payoutsEnabled || checks >= 40) {
          stopConnectPolling()
          if (connectStatus.value.payoutsEnabled) {
            pendingConnectUrl.value = ''
            message.value = 'Compte Stripe Connect vérifié ! Vous pouvez désormais retirer vos fonds.'
          }
        }
      }, 3000)
    }
    await openStripeExternalUrl(url)
  } catch (error: any) {
    message.value = error.response?.data?.message || error.message || 'Impossible de lancer Stripe Connect.'
    isError.value = true
  } finally {
    connectLoading.value = false
  }
}

const openConnectDashboard = async () => {
  connectLoading.value = true
  try {
    const res = await axios.post('/finance/stripe/connect/dashboard')
    if (res.data?.url) {
      await openStripeExternalUrl(res.data.url)
    }
  } catch (error: any) {
    message.value = error.response?.data?.message || error.message || 'Impossible d’ouvrir le tableau de bord Stripe.'
    isError.value = true
  } finally {
    connectLoading.value = false
  }
}

const formatTxType = (type: string) => {
  switch (String(type).toUpperCase()) {
    case 'DEPOSIT':
      return 'Dépôt'
    case 'WITHDRAWAL':
      return 'Retrait'
    case 'REFUND':
      return 'Remboursement'
    case 'DISPUTE':
      return 'Litige'
    case 'PURCHASE':
      return 'Achat'
    case 'TRANSFER':
      return 'Transfert'
    default:
      return type
  }
}

const isPositiveTx = (t: Transaction) => {
  if (Number(t.amount) > 0 && t.type === 'DEPOSIT') return true
  return Number(t.amount) > 0 && !['WITHDRAWAL', 'REFUND', 'DISPUTE'].includes(String(t.type).toUpperCase())
}

const onWalletUpdatedEvent = (event: Event) => {
  const detail = (event as CustomEvent)?.detail
  if (detail?.type === 'deposit') {
    stopSessionPolling()
    pendingCheckoutUrl.value = ''
    pendingSessionId.value = ''
  }
  void userStore.fetchProfile()
  void fetchHistory()
  void fetchConnectStatus()
}

onMounted(async () => {
  window.addEventListener('wallet:updated', onWalletUpdatedEvent)
  await Promise.all([fetchHistory(), fetchStripeConfig(), fetchConnectStatus()])

  const stripeState = route.query?.stripe
  const sessionId = route.query?.session_id
  if (stripeState === 'success' && typeof sessionId === 'string' && sessionId) {
    activeTab.value = 'deposit'
    message.value = 'Paiement détecté, confirmation du crédit en cours...'
    isError.value = false
    pollCheckoutSession(sessionId)
  } else if (stripeState === 'cancel') {
    activeTab.value = 'deposit'
    message.value = 'Paiement annulé. Aucun montant n’a été débité.'
    isError.value = true
  }

  const connectState = route.query?.connect
  if (connectState === 'return' || connectState === 'refresh') {
    activeTab.value = 'withdraw'
    await fetchConnectStatus()
  }
})

onUnmounted(() => {
  stopSessionPolling()
  stopConnectPolling()
  closeDepositSuccessModal()
  window.removeEventListener('wallet:updated', onWalletUpdatedEvent)
})
</script>

<template>
  <div class="wallet-page">
    <div class="wallet-container">
      <h1 class="page-title">Portefeuille</h1>

      <div v-if="walletFrozen" class="frozen-banner" role="alert">
        <i class="fas fa-shield-alt"></i>
        <span>Portefeuille temporairement gelé suite à un litige Stripe en cours d’examen.</span>
      </div>

      <!-- Balance Card -->
      <div class="balance-card">
        <div class="balance-top">
          <div class="balance-label">Solde disponible</div>
          <span class="currency-locked-badge" title="Devise verrouillée selon votre localisation">
            <svg class="lock-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
            {{ currencyBadgeLabel }}
          </span>
        </div>
        <div class="balance-amount">{{ balance }} {{ currency }}</div>
      </div>

      <!-- Action Tabs -->
      <div class="wallet-tabs">
        <button
          :class="['tab-btn', { active: activeTab === 'deposit' }]"
          @click="activeTab = 'deposit'; message = ''"
        >
          Dépôt
        </button>
        <button
          :class="['tab-btn', { active: activeTab === 'withdraw' }]"
          @click="activeTab = 'withdraw'; message = ''"
        >
          Retrait
        </button>
        <button
          :class="['tab-btn', { active: activeTab === 'history' }]"
          @click="activeTab = 'history'; message = ''"
        >
          Historique
        </button>
      </div>

      <!-- Deposit Form (Stripe Checkout v1) -->
      <div v-if="activeTab === 'deposit'" class="transaction-form">
        <div class="quick-amounts">
          <button
            v-for="preset in QUICK_AMOUNTS"
            :key="preset"
            type="button"
            class="quick-chip"
            @click="amount = String(preset)"
          >
            {{ preset }} {{ currency }}
          </button>
        </div>

        <div class="form-group">
          <label>Montant ({{ currency }})</label>
          <input
            v-model="amount"
            type="number"
            placeholder="0.00"
            min="1"
            step="0.01"
            class="amount-input"
          />
        </div>

        <div v-if="message" :class="['status-message', isError ? 'error' : 'success']">
          {{ message }}
        </div>

        <button
          class="action-btn"
          :disabled="isLoading || walletFrozen"
          @click="handleTransaction"
        >
          <span v-if="isLoading">Redirection vers Stripe...</span>
          <span v-else>Déposer via Stripe</span>
        </button>

        <div v-if="pendingCheckoutUrl" class="pending-stripe-box">
          <span v-if="isPollingDeposit">En attente de confirmation du paiement...</span>
          <a :href="pendingCheckoutUrl" target="_blank" rel="noopener noreferrer" class="stripe-fallback-link">
            Rouvrir la page de paiement Stripe
          </a>
        </div>

        <p class="note">
          Paiement sécurisé par Stripe (Carte, TWINT, Apple Pay). Crédit automatique après confirmation.
        </p>
      </div>

      <!-- Withdraw Form (Stripe Connect Express v2) -->
      <div v-if="activeTab === 'withdraw'" class="transaction-form">
        <div v-if="!connectStatus.payoutsEnabled" class="connect-onboarding-card">
          <h3>Compte Stripe Connect requis</h3>
          <p class="connect-desc">
            Reliez votre compte bancaire via Stripe Connect Express pour recevoir vos retraits en toute sécurité.
          </p>

          <div class="form-group">
            <label>Pays de résidence fiscale</label>
            <select v-model="connectCountry" class="amount-input">
              <option v-for="c in CONNECT_COUNTRIES" :key="c.code" :value="c.code">{{ c.label }}</option>
            </select>
          </div>

          <div v-if="message" :class="['status-message', isError ? 'error' : 'success']">
            {{ message }}
          </div>

          <div class="connect-actions">
            <button
              class="action-btn"
              :disabled="connectLoading || walletFrozen"
              @click="startConnectOnboarding"
            >
              <span v-if="connectLoading">Ouverture de Stripe Connect...</span>
              <span v-else-if="connectStatus.connected">Finaliser Stripe Connect</span>
              <span v-else>Configurer Stripe Connect</span>
            </button>

            <button
              type="button"
              class="secondary-btn"
              :disabled="connectLoading"
              @click="fetchConnectStatus"
            >
              Vérifier le statut
            </button>
          </div>

          <a
            v-if="pendingConnectUrl"
            :href="pendingConnectUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="stripe-fallback-link"
          >
            Rouvrir le formulaire Stripe Connect
          </a>
        </div>

        <div v-else>
          <div class="connect-verified-bar">
            <span class="connect-badge">Stripe Connect vérifié</span>
            <button type="button" class="link-btn" :disabled="connectLoading" @click="openConnectDashboard">
              Ouvrir mon tableau de bord Stripe
            </button>
          </div>

          <div class="form-group">
            <label>Montant à retirer ({{ currency }})</label>
            <input
              v-model="amount"
              type="number"
              placeholder="0.00"
              min="1"
              step="0.01"
              class="amount-input"
            />
          </div>

          <div v-if="message" :class="['status-message', isError ? 'error' : 'success']">
            {{ message }}
          </div>

          <button
            class="action-btn"
            :disabled="isLoading || walletFrozen"
            @click="handleTransaction"
          >
            <span v-if="isLoading">Transfert en cours...</span>
            <span v-else>Retirer les fonds</span>
          </button>
        </div>
      </div>

      <!-- History -->
      <div v-if="activeTab === 'history'" class="history-list">
        <div v-if="transactions.length === 0" class="empty-state">
          Aucune transaction récente.
        </div>
        <div v-else class="transaction-item" v-for="t in transactions" :key="t.id">
          <div class="t-info">
            <span class="t-type" :class="t.type.toLowerCase()">{{ formatTxType(t.type) }}</span>
            <span v-if="t.status && t.status !== 'COMPLETED'" class="t-status" :class="t.status.toLowerCase()">
              {{ t.status }}
            </span>
            <span class="t-date">{{ new Date(t.createdAt).toLocaleDateString() }}</span>
          </div>
          <div class="t-amount" :class="{ positive: isPositiveTx(t), negative: !isPositiveTx(t) }">
            {{ isPositiveTx(t) ? '+' : '-' }}{{ Math.abs(Number(t.amount)).toFixed(2) }} {{ t.currency }}
          </div>
        </div>
      </div>
    </div>
    <!-- Celebratory 10s Deposit Confirmation Modal -->
    <div v-if="showDepositSuccessModal" class="deposit-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="deposit-modal-title">
      <div class="deposit-modal">
        <div class="deposit-checkmark-wrap">
          <svg class="deposit-checkmark" viewBox="0 0 52 52" aria-hidden="true">
            <circle class="deposit-checkmark-circle" cx="26" cy="26" r="24" fill="none" />
            <path class="deposit-checkmark-check" fill="none" d="M15 27l7 7 15-15" />
          </svg>
        </div>
        <h2 id="deposit-modal-title" class="deposit-modal-title">
          Paiement reçu ! +{{ depositSuccessAmount }} {{ depositSuccessCurrency }}
        </h2>
        <p class="deposit-modal-balance">
          Nouveau solde : <strong>{{ balance }} {{ currency }}</strong>
        </p>
        <div class="deposit-progress-track" aria-hidden="true">
          <div
            class="deposit-progress-bar"
            :style="{ width: `${(depositModalCountdown / 10) * 100}%` }"
          ></div>
        </div>
        <p class="deposit-modal-countdown">Fermeture automatique dans {{ depositModalCountdown }}s</p>
        <button type="button" class="deposit-modal-close" @click="closeDepositSuccessModal">
          Fermer
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wallet-page {
  min-height: 100vh;
  padding: 64px 20px;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  color: #f3f4f6;
}

.wallet-container {
  width: 100%;
  max-width: 560px;
  background: #13151c;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 16px;
  padding: 32px;
  position: relative;
  z-index: 2;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);
}

.page-title {
  text-align: left;
  font-size: 1.5rem;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #f9fafb;
  margin: 0 0 24px;
}

.frozen-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  background: rgba(239, 68, 68, 0.12);
  border: 1px solid rgba(239, 68, 68, 0.3);
  color: #fca5a5;
  border-radius: 10px;
  padding: 12px 14px;
  margin-bottom: 20px;
  font-size: 0.875rem;
}

.balance-card {
  background: #1a1d26;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 12px;
  padding: 24px;
  margin-bottom: 24px;
}

.balance-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.balance-label {
  color: #9ca3af;
  font-size: 0.8rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.08em;
}

.currency-locked-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: #13151c;
  color: #d1d5db;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 6px;
  padding: 4px 10px;
  font-size: 0.78rem;
  font-weight: 600;
  user-select: none;
}

.lock-icon {
  width: 12px;
  height: 12px;
  color: #9ca3af;
}

.balance-amount {
  font-size: 2.4rem;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #ffffff;
  font-variant-numeric: tabular-nums;
}

.wallet-tabs {
  display: flex;
  gap: 6px;
  margin-bottom: 24px;
  background: #1a1d26;
  border: 1px solid rgba(255, 255, 255, 0.08);
  padding: 4px;
  border-radius: 10px;
}

.tab-btn {
  flex: 1;
  padding: 10px 12px;
  border: none;
  background: transparent;
  color: #9ca3af;
  cursor: pointer;
  border-radius: 7px;
  font-size: 0.9rem;
  font-weight: 600;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.tab-btn:hover {
  color: #e5e7eb;
}

.tab-btn.active {
  background: #252936;
  color: #ffffff;
}

.quick-amounts {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  margin-bottom: 16px;
}

.quick-chip {
  padding: 9px 8px;
  background: #1a1d26;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 8px;
  color: #e5e7eb;
  font-weight: 600;
  font-size: 0.85rem;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.quick-chip:hover {
  border-color: rgba(255, 255, 255, 0.22);
  background: #222632;
}

.form-group {
  margin-bottom: 20px;
}

.form-group label {
  display: block;
  margin-bottom: 8px;
  font-size: 0.875rem;
  font-weight: 500;
  color: #9ca3af;
}

.amount-input {
  width: 100%;
  padding: 13px 14px;
  background: #1a1d26;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 8px;
  color: #ffffff;
  font-size: 1.05rem;
  outline: none;
  transition: border-color 0.15s ease;
}

.amount-input:focus {
  border-color: #635bff;
}

.action-btn {
  width: 100%;
  padding: 13px 16px;
  background: #635bff;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 8px;
  color: #ffffff;
  font-size: 0.975rem;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.action-btn:hover:not(:disabled) {
  background: #544be8;
}

.action-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.secondary-btn {
  width: 100%;
  padding: 11px 14px;
  background: #1a1d26;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 8px;
  color: #e5e7eb;
  font-size: 0.9rem;
  font-weight: 600;
  cursor: pointer;
}

.secondary-btn:hover:not(:disabled) {
  background: #222632;
}

.connect-onboarding-card h3 {
  margin: 0 0 8px;
  font-size: 1.15rem;
  color: #fff;
}

.connect-desc {
  margin: 0 0 18px;
  font-size: 0.9rem;
  color: var(--text-secondary);
}

.connect-actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.connect-verified-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  background: rgba(46, 213, 115, 0.12);
  border: 1px solid rgba(46, 213, 115, 0.35);
  border-radius: 8px;
  padding: 10px 14px;
  margin-bottom: 18px;
}

.connect-badge {
  color: #2ed573;
  font-weight: 600;
  font-size: 0.9rem;
}

.link-btn {
  background: none;
  border: none;
  color: #93c5fd;
  font-size: 0.85rem;
  cursor: pointer;
  text-decoration: underline;
}

.pending-stripe-box {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  font-size: 0.85rem;
  color: #9ca3af;
}

.stripe-fallback-link {
  display: inline-block;
  margin-top: 6px;
  color: #93c5fd;
  font-size: 0.85rem;
  text-decoration: underline;
}

.status-message {
  padding: 10px;
  margin-bottom: 18px;
  border-radius: 6px;
  text-align: center;
}

.status-message.success {
  background: rgba(46, 213, 115, 0.2);
  color: #2ed573;
}

.status-message.error {
  background: rgba(255, 71, 87, 0.2);
  color: #ff4757;
}

.note {
  font-size: 0.8rem;
  color: var(--text-muted);
  text-align: center;
  margin-top: 15px;
}

.transaction-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 15px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
}

.t-info {
  display: flex;
  align-items: center;
  gap: 8px;
}

.t-type {
  font-weight: 600;
  font-size: 0.9rem;
  padding: 4px 8px;
  border-radius: 4px;
}

.t-type.deposit {
  background: rgba(46, 213, 115, 0.1);
  color: #2ed573;
}

.t-type.withdrawal,
.t-type.refund,
.t-type.dispute {
  background: rgba(255, 71, 87, 0.1);
  color: #ff4757;
}

.t-status {
  font-size: 0.72rem;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.1);
  color: var(--text-secondary);
}

.t-status.disputed,
.t-status.failed {
  background: rgba(255, 71, 87, 0.2);
  color: #ff8a93;
}

.t-date {
  font-size: 0.8rem;
  color: var(--text-muted);
}

.t-amount {
  font-weight: 700;
}

.t-amount.positive {
  color: #2ed573;
}

.t-amount.negative {
  color: #ff4757;
}

.empty-state {
  text-align: center;
  color: #6b7280;
  padding: 30px;
}

.deposit-modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(9, 11, 16, 0.78);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  z-index: 1000;
}

.deposit-modal {
  width: 100%;
  max-width: 420px;
  background: #13151c;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 16px;
  padding: 32px 28px;
  text-align: center;
  box-shadow: 0 24px 48px rgba(0, 0, 0, 0.55);
}

.deposit-checkmark-wrap {
  width: 64px;
  height: 64px;
  margin: 0 auto 18px;
}

.deposit-checkmark {
  width: 64px;
  height: 64px;
}

.deposit-checkmark-circle {
  stroke: #22c55e;
  stroke-width: 3;
  stroke-dasharray: 151;
  stroke-dashoffset: 151;
  animation: checkmark-circle 0.45s ease-out forwards;
}

.deposit-checkmark-check {
  stroke: #22c55e;
  stroke-width: 3.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 40;
  stroke-dashoffset: 40;
  animation: checkmark-stroke 0.35s 0.3s ease-out forwards;
}

@keyframes checkmark-circle {
  to {
    stroke-dashoffset: 0;
  }
}

@keyframes checkmark-stroke {
  to {
    stroke-dashoffset: 0;
  }
}

.deposit-modal-title {
  margin: 0 0 8px;
  font-size: 1.35rem;
  font-weight: 700;
  color: #ffffff;
}

.deposit-modal-balance {
  margin: 0 0 20px;
  font-size: 0.95rem;
  color: #9ca3af;
}

.deposit-modal-balance strong {
  color: #f3f4f6;
}

.deposit-progress-track {
  width: 100%;
  height: 5px;
  background: #1a1d26;
  border-radius: 999px;
  overflow: hidden;
  margin-bottom: 10px;
}

.deposit-progress-bar {
  height: 100%;
  background: #22c55e;
  transition: width 0.9s linear;
}

.deposit-modal-countdown {
  margin: 0 0 18px;
  font-size: 0.8rem;
  color: #6b7280;
}

.deposit-modal-close {
  width: 100%;
  padding: 11px 16px;
  background: #1a1d26;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  color: #f3f4f6;
  font-size: 0.92rem;
  font-weight: 600;
  cursor: pointer;
}

.deposit-modal-close:hover {
  background: #222632;
}
:global(.light-mode) .wallet-page {
  color: #0f172a;
}

:global(.light-mode) .balance-card,
:global(.light-mode) .panel-card,
:global(.light-mode) .modal-card {
  background: #ffffff;
  border-color: rgba(15, 23, 42, 0.12);
  color: #0f172a;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06);
}

:global(.light-mode) .amount-chip,
:global(.light-mode) .tab-btn,
:global(.light-mode) .field-input {
  background: #f1f5f9;
  border-color: rgba(15, 23, 42, 0.12);
  color: #0f172a;
}

:global(.light-mode) .tab-btn.active,
:global(.light-mode) .amount-chip.active {
  background: #635bff;
  color: #ffffff;
  border-color: #635bff;
}
</style>
