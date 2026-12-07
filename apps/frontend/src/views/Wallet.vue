<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useUserStore } from '../stores/userStore'
import tauriAPI from '../tauri-adapter'
import axios from 'axios'

const route = useRoute()
const userStore = useUserStore()

const SUPPORTED_CURRENCIES = ['CHF', 'EUR', 'USD', 'GBP'] as const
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

const selectedCurrency = ref<string>(userStore.user?.currency || 'CHF')
watch(
  () => userStore.user?.currency,
  (val) => {
    if (val && !selectedCurrency.value) {
      selectedCurrency.value = val
    }
  }
)

const balance = computed(() => {
  const key = selectedCurrency.value.toLowerCase()
  const raw = userStore.user?.balances?.[key]
  return Number(raw || 0).toFixed(2)
})
const currency = computed(() => selectedCurrency.value)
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
        await Promise.all([userStore.fetchProfile(), fetchHistory()])
        message.value = `Dépôt confirmé : +${Number(res.data.amount || 0).toFixed(2)} ${res.data.currency || currency.value}`
        isError.value = false
        amount.value = ''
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
          <div class="balance-label">Solde Actuel</div>
          <select v-model="selectedCurrency" class="currency-select" aria-label="Devise du portefeuille">
            <option v-for="cur in SUPPORTED_CURRENCIES" :key="cur" :value="cur">{{ cur }}</option>
          </select>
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
  </div>
</template>

<style scoped>
.wallet-page {
  min-height: 100vh;
  padding: 100px 20px;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  color: #fff;
}

.wallet-container {
  width: 100%;
  max-width: 600px;
  background: rgba(30, 25, 40, 0.7);
  backdrop-filter: blur(20px);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 20px;
  padding: 40px;
  position: relative;
  z-index: 2;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.5);
}

.page-title {
  text-align: center;
  font-size: 2rem;
  margin-bottom: 24px;
  background: linear-gradient(to right, #fff, #ff7eb3);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
}

.frozen-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  background: rgba(255, 71, 87, 0.18);
  border: 1px solid rgba(255, 71, 87, 0.5);
  color: #ffb3ba;
  border-radius: 10px;
  padding: 12px 14px;
  margin-bottom: 20px;
  font-size: 0.9rem;
}

.balance-card {
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.1) 0%, rgba(255, 255, 255, 0.05) 100%);
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 15px;
  padding: 26px 30px;
  text-align: center;
  margin-bottom: 26px;
}

.balance-top {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin-bottom: 10px;
}

.balance-label {
  color: var(--text-secondary);
  font-size: 0.9rem;
  text-transform: uppercase;
  letter-spacing: 2px;
}

.currency-select {
  background: rgba(0, 0, 0, 0.35);
  color: #fff;
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 0.85rem;
  font-weight: 600;
  cursor: pointer;
}

.balance-amount {
  font-size: 3rem;
  font-weight: 700;
  color: #fff;
  text-shadow: 0 0 20px rgba(255, 126, 179, 0.5);
}

.wallet-tabs {
  display: flex;
  gap: 10px;
  margin-bottom: 26px;
  background: rgba(0, 0, 0, 0.2);
  padding: 5px;
  border-radius: 12px;
}

.tab-btn {
  flex: 1;
  padding: 12px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  border-radius: 8px;
  font-weight: 600;
  transition: all 0.3s ease;
}

.tab-btn.active {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  box-shadow: 0 4px 15px rgba(0, 0, 0, 0.2);
}

.quick-amounts {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  margin-bottom: 16px;
}

.quick-chip {
  padding: 8px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  color: #fff;
  font-weight: 600;
  font-size: 0.85rem;
  cursor: pointer;
  transition: border-color 0.2s, background 0.2s;
}

.quick-chip:hover {
  border-color: var(--accent-primary);
  background: rgba(255, 126, 179, 0.15);
}

.form-group {
  margin-bottom: 20px;
}

.form-group label {
  display: block;
  margin-bottom: 8px;
  color: var(--text-secondary);
}

.amount-input {
  width: 100%;
  padding: 15px;
  background: rgba(0, 0, 0, 0.3);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 8px;
  color: #fff;
  font-size: 1.1rem;
  outline: none;
}

.amount-input:focus {
  border-color: var(--accent-primary);
}

.action-btn {
  width: 100%;
  padding: 15px;
  background: linear-gradient(45deg, #ff7eb3, #ff758c);
  border: none;
  border-radius: 8px;
  color: #fff;
  font-size: 1.05rem;
  font-weight: 600;
  cursor: pointer;
  transition: transform 0.2s;
}

.action-btn:hover:not(:disabled) {
  transform: translateY(-2px);
  box-shadow: 0 10px 20px rgba(255, 117, 140, 0.3);
}

.action-btn:disabled {
  opacity: 0.65;
  cursor: not-allowed;
  transform: none;
}

.secondary-btn {
  width: 100%;
  padding: 12px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 8px;
  color: #fff;
  font-size: 0.95rem;
  font-weight: 600;
  cursor: pointer;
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
  color: #7afcff;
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
  color: var(--text-secondary);
}

.stripe-fallback-link {
  display: inline-block;
  margin-top: 6px;
  color: #7afcff;
  font-size: 0.88rem;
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
  color: var(--text-muted);
  padding: 30px;
}
</style>
