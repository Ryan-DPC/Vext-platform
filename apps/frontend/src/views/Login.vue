<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue'
import { useUserStore } from '../stores/userStore'
import { useRouter } from 'vue-router'
import axios from 'axios'
import QRCode from 'qrcode'
import { detectClientPlatform, normalizeSixDigits } from '../utils/qrAuth'

type QuickTab = 'qr' | 'code'
type QrStatus = 'loading' | 'pending' | 'scanned' | 'approved' | 'rejected' | 'expired' | 'error'

const email = ref('')
const password = ref('')
const showPassword = ref(false)
const rememberMe = ref(false)
const error = ref('')
const userStore = useUserStore()
const router = useRouter()

// Quick Auth (QR + 3-3 Code)
const activeQuickTab = ref<QuickTab>('qr')

// QR State
const qrStatus = ref<QrStatus>('loading')
const qrDataUrl = ref('')
const qrFormattedCode = ref('')
const qrChallengeId = ref('')
const qrPollSecret = ref('')
const qrSecondsLeft = ref(180)
const qrError = ref('')

// Mobile -> Desktop 3-3 Quick Code State
const quickDigits = ref<string[]>(['', '', '', '', '', ''])
const quickInputRefs = ref<(HTMLInputElement | null)[]>([])
const quickCodeLoading = ref(false)
const quickCodeError = ref('')

let pollIntervalId: ReturnType<typeof setInterval> | null = null
let countdownIntervalId: ReturnType<typeof setInterval> | null = null
let isPollingRequest = false

const stopQrTimers = () => {
    if (pollIntervalId !== null) {
        clearInterval(pollIntervalId)
        pollIntervalId = null
    }
    if (countdownIntervalId !== null) {
        clearInterval(countdownIntervalId)
        countdownIntervalId = null
    }
}

const qrStatusLabel = computed(() => {
    switch (qrStatus.value) {
        case 'loading':
            return 'Génération du QR code...'
        case 'pending':
            return 'Scannez avec VEXT Mobile'
        case 'scanned':
            return 'QR scanné ! Confirmez sur votre téléphone...'
        case 'approved':
            return 'Connexion autorisée ! Redirection...'
        case 'rejected':
            return 'Demande refusée depuis le mobile.'
        case 'expired':
            return 'Session expirée.'
        case 'error':
            return qrError.value || 'Service QR indisponible.'
        default:
            return ''
    }
})

const qrCountdownFormatted = computed(() => {
    const secs = Math.max(0, qrSecondsLeft.value)
    const min = Math.floor(secs / 60)
    const rem = secs % 60
    return `${min}:${rem.toString().padStart(2, '0')}`
})

const isQuickCodeComplete = computed(() => quickDigits.value.every((d) => d.length === 1))

const pollQrStatus = async () => {
    if (!qrChallengeId.value || !qrPollSecret.value || isPollingRequest) return
    if (qrStatus.value === 'approved' || qrStatus.value === 'expired' || qrStatus.value === 'rejected') {
        return
    }

    isPollingRequest = true
    try {
        const res = await axios.post('/auth/qr/poll', {
            challengeId: qrChallengeId.value,
            pollSecret: qrPollSecret.value
        })

        const status = res.data?.status as QrStatus | undefined
        if (status === 'approved' && res.data?.token) {
            qrStatus.value = 'approved'
            stopQrTimers()
            await userStore.loginWithToken(res.data.token, rememberMe.value, res.data.user)
            router.push('/home')
        } else if (status === 'scanned') {
            qrStatus.value = 'scanned'
        } else if (status === 'rejected') {
            qrStatus.value = 'rejected'
            stopQrTimers()
        } else if (status === 'expired') {
            qrStatus.value = 'expired'
            qrSecondsLeft.value = 0
            stopQrTimers()
        }
    } catch (e: any) {
        if (e.response?.status === 401 || e.response?.status === 404) {
            qrStatus.value = 'expired'
            stopQrTimers()
        }
    } finally {
        isPollingRequest = false
    }
}

const initQrSession = async () => {
    stopQrTimers()
    qrStatus.value = 'loading'
    qrError.value = ''
    qrDataUrl.value = ''
    qrFormattedCode.value = ''

    try {
        const meta = detectClientPlatform()
        const res = await axios.post('/auth/qr/session', meta)
        const data = res.data

        qrChallengeId.value = data.challengeId
        qrPollSecret.value = data.pollSecret
        qrFormattedCode.value = data.formattedCode
        qrSecondsLeft.value = Number(data.expiresIn) || 180

        const svg = await QRCode.toString(data.qrPayload, {
            type: 'svg',
            margin: 2,
            width: 184,
            color: {
                dark: '#0f0a15',
                light: '#ffffff'
            }
        })
        qrDataUrl.value = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
        qrStatus.value = 'pending'

        pollIntervalId = setInterval(() => {
            void pollQrStatus()
        }, 2000)

        countdownIntervalId = setInterval(() => {
            if (qrSecondsLeft.value > 0) {
                qrSecondsLeft.value -= 1
            } else if (qrStatus.value === 'pending' || qrStatus.value === 'scanned') {
                qrStatus.value = 'expired'
                stopQrTimers()
            }
        }, 1000)
    } catch (e: any) {
        qrStatus.value = 'error'
        qrError.value = e.response?.data?.message || 'Impossible de contacter le serveur.'
    }
}

const switchQuickTab = (tab: QuickTab) => {
    activeQuickTab.value = tab
    quickCodeError.value = ''
    if (tab === 'code') {
        nextTick(() => {
            quickInputRefs.value[0]?.focus()
        })
    } else if (qrStatus.value === 'expired' || qrStatus.value === 'error' || qrStatus.value === 'rejected') {
        void initQrSession()
    }
}

const setQuickInputRef = (index: number, el: unknown) => {
    quickInputRefs.value[index] = (el as HTMLInputElement | null) ?? null
}

const handleQuickDigitInput = (index: number, event: Event) => {
    const target = event.target as HTMLInputElement
    const clean = target.value.replace(/\D/g, '')
    quickDigits.value[index] = clean.length > 0 ? clean[clean.length - 1] ?? '' : ''
    quickCodeError.value = ''

    if (quickDigits.value[index] && index < 5) {
        quickInputRefs.value[index + 1]?.focus()
    }

    if (quickDigits.value.every((d) => d.length === 1)) {
        void handleQuickCodeLogin()
    }
}

const handleQuickDigitKeyDown = (index: number, event: KeyboardEvent) => {
    if (event.key === 'Backspace' && !quickDigits.value[index] && index > 0) {
        quickDigits.value[index - 1] = ''
        quickInputRefs.value[index - 1]?.focus()
    } else if (event.key === 'ArrowLeft' && index > 0) {
        quickInputRefs.value[index - 1]?.focus()
    } else if (event.key === 'ArrowRight' && index < 5) {
        quickInputRefs.value[index + 1]?.focus()
    }
}

const handleQuickCodePaste = (event: ClipboardEvent) => {
    event.preventDefault()
    const raw = event.clipboardData?.getData('text') || ''
    const clean = normalizeSixDigits(raw)
    if (!clean) return

    for (let i = 0; i < 6; i++) {
        quickDigits.value[i] = clean[i] ?? ''
    }

    const focusIdx = Math.min(clean.length, 5)
    quickInputRefs.value[focusIdx]?.focus()

    if (clean.length === 6) {
        void handleQuickCodeLogin()
    }
}

const handleQuickCodeLogin = async () => {
    const code = quickDigits.value.join('')
    if (code.length !== 6 || quickCodeLoading.value) {
        if (code.length !== 6) {
            quickCodeError.value = 'Veuillez saisir les 6 chiffres du code mobile.'
        }
        return
    }

    quickCodeError.value = ''
    quickCodeLoading.value = true
    try {
        const res = await axios.post('/auth/qr/quick-code/redeem', { code })
        if (res.data?.token) {
            stopQrTimers()
            await userStore.loginWithToken(res.data.token, rememberMe.value, res.data.user)
            router.push('/home')
        }
    } catch (e: any) {
        quickCodeError.value = e.response?.data?.message || 'Code 3 - 3 invalide ou expiré.'
    } finally {
        quickCodeLoading.value = false
    }
}

onMounted(() => {
    void initQrSession()
})

onUnmounted(() => {
    stopQrTimers()
})

const handleLogin = async () => {
    error.value = ''
    try {
        await userStore.login(email.value, password.value, rememberMe.value)
        stopQrTimers()
        router.push('/home')
    } catch (e: any) {
        if (e.response?.data?.requiresVerification) {
            stopQrTimers()
            router.push({
                path: '/verify-email',
                query: { email: e.response.data.email || email.value }
            })
            return
        }
        error.value = e.response?.data?.message || 'Login failed'
    }
}
</script>

<template>
    <div class="login-container">
        <!-- Ambient Background -->
        <div class="bg-glow pink-glow"></div>
        <div class="bg-glow cyan-glow"></div>

        <div class="login-shell">
            <!-- Left Panel: Classic Credentials -->
            <div class="login-card">
                <div class="logo-header">
                    <img src="@/assets/images/logo.png" alt="VEXT" class="login-logo" />
                    <h1>Welcome Back</h1>
                    <p class="subtitle">Enter VEXT</p>
                </div>

                <form @submit.prevent="handleLogin">
                    <div class="form-group">
                        <div class="input-wrapper">
                            <i class="fas fa-user input-icon"></i>
                            <input
                                type="text"
                                v-model="email"
                                required
                                placeholder="Username or Email"
                                name="username"
                                autocomplete="username"
                            />
                        </div>
                    </div>
                    <div class="form-group">
                        <div class="input-wrapper">
                            <i class="fas fa-lock input-icon"></i>
                            <input
                                :type="showPassword ? 'text' : 'password'"
                                v-model="password"
                                required
                                placeholder="Password"
                                name="password"
                                autocomplete="current-password"
                            />
                            <button type="button" class="toggle-password" @click="showPassword = !showPassword">
                                <i :class="showPassword ? 'fas fa-eye-slash' : 'fas fa-eye'"></i>
                            </button>
                        </div>
                    </div>

                    <div v-if="error" class="error-msg">
                        <i class="fas fa-exclamation-circle"></i> {{ error }}
                    </div>

                    <div class="options-row">
                        <label class="remember-me">
                            <input type="checkbox" v-model="rememberMe">
                            <span>Remember me</span>
                        </label>
                        <router-link to="/forgot-password" class="forgot-password">Forgot Password?</router-link>
                    </div>

                    <button type="submit" :disabled="userStore.isLoading" class="btn-primary">
                        {{ userStore.isLoading ? 'AUTHENTICATING...' : 'LOGIN' }}
                    </button>

                    <div class="register-link">
                        New to VEXT?
                        <router-link to="/register">Create Account</router-link>
                    </div>
                </form>
            </div>

            <!-- Right Panel: Quick Auth (QR + 3-3 Mobile Code) -->
            <div class="quick-auth-panel">
                <div class="quick-auth-header">
                    <span class="mobile-badge">
                        <i class="fas fa-mobile-alt"></i> VEXT Mobile
                    </span>
                    <h2>Connexion rapide</h2>
                </div>

                <div class="quick-tabs">
                    <button
                        type="button"
                        class="quick-tab-btn"
                        :class="{ active: activeQuickTab === 'qr' }"
                        @click="switchQuickTab('qr')"
                    >
                        <i class="fas fa-qrcode"></i> Code QR
                    </button>
                    <button
                        type="button"
                        class="quick-tab-btn"
                        :class="{ active: activeQuickTab === 'code' }"
                        @click="switchQuickTab('code')"
                    >
                        <i class="fas fa-key"></i> Code 3 - 3
                    </button>
                </div>

                <!-- QR Mode -->
                <div v-if="activeQuickTab === 'qr'" class="qr-panel-body">
                    <div class="qr-frame" :class="qrStatus">
                        <img
                            v-if="qrDataUrl && qrStatus !== 'expired' && qrStatus !== 'rejected' && qrStatus !== 'error'"
                            :src="qrDataUrl"
                            alt="VEXT QR Login"
                            class="qr-image"
                        />
                        <div v-else-if="qrStatus === 'loading'" class="qr-placeholder">
                            <i class="fas fa-spinner fa-spin"></i>
                        </div>
                        <div v-else class="qr-overlay-state">
                            <i
                                :class="
                                    qrStatus === 'rejected'
                                        ? 'fas fa-ban'
                                        : qrStatus === 'error'
                                          ? 'fas fa-exclamation-triangle'
                                          : 'fas fa-clock'
                                "
                            ></i>
                            <button type="button" class="btn-refresh-qr" @click="initQrSession">
                                <i class="fas fa-redo"></i> Nouveau QR
                            </button>
                        </div>

                        <div v-if="qrStatus === 'scanned'" class="qr-scanned-overlay">
                            <i class="fas fa-mobile-alt"></i>
                            <span>Confirmation en cours...</span>
                        </div>
                    </div>

                    <div class="qr-status-pill" :class="qrStatus">
                        <span class="status-dot"></span>
                        <span>{{ qrStatusLabel }}</span>
                        <span
                            v-if="qrStatus === 'pending' || qrStatus === 'scanned'"
                            class="qr-timer"
                        >
                            {{ qrCountdownFormatted }}
                        </span>
                    </div>

                    <div v-if="qrFormattedCode" class="pairing-code-box">
                        <span class="pairing-label">Ou saisissez ce code sur mobile</span>
                        <div class="pairing-code-value" data-testid="desktop-pairing-code">
                            {{ qrFormattedCode }}
                        </div>
                    </div>
                </div>

                <!-- Mobile -> Desktop 3-3 Quick Code Mode -->
                <div v-else class="three-three-panel">
                    <p class="three-three-desc">
                        Ouvrez <strong>VEXT Mobile → Code 3 - 3</strong> et saisissez le code à 6 chiffres affiché sur votre téléphone.
                    </p>

                    <form @submit.prevent="handleQuickCodeLogin" class="three-three-form">
                        <div class="three-three-inputs" @paste="handleQuickCodePaste">
                            <div class="digit-group">
                                <input
                                    v-for="idx in [0, 1, 2]"
                                    :key="idx"
                                    :ref="(el) => setQuickInputRef(idx, el)"
                                    type="text"
                                    inputmode="numeric"
                                    maxlength="1"
                                    class="digit-box"
                                    :class="{ filled: quickDigits[idx] !== '' }"
                                    :value="quickDigits[idx]"
                                    :aria-label="`Chiffre ${idx + 1}`"
                                    @input="handleQuickDigitInput(idx, $event)"
                                    @keydown="handleQuickDigitKeyDown(idx, $event)"
                                />
                            </div>
                            <span class="three-three-sep" aria-hidden="true">—</span>
                            <div class="digit-group">
                                <input
                                    v-for="idx in [3, 4, 5]"
                                    :key="idx"
                                    :ref="(el) => setQuickInputRef(idx, el)"
                                    type="text"
                                    inputmode="numeric"
                                    maxlength="1"
                                    class="digit-box"
                                    :class="{ filled: quickDigits[idx] !== '' }"
                                    :value="quickDigits[idx]"
                                    :aria-label="`Chiffre ${idx + 1}`"
                                    @input="handleQuickDigitInput(idx, $event)"
                                    @keydown="handleQuickDigitKeyDown(idx, $event)"
                                />
                            </div>
                        </div>

                        <div v-if="quickCodeError" class="error-msg">
                            <i class="fas fa-exclamation-circle"></i> {{ quickCodeError }}
                        </div>

                        <button
                            type="submit"
                            class="btn-quick-submit"
                            :disabled="quickCodeLoading || !isQuickCodeComplete"
                        >
                            {{ quickCodeLoading ? 'VÉRIFICATION...' : 'VALIDER LE CODE' }}
                        </button>
                    </form>
                </div>
            </div>
        </div>
    </div>
</template>

<style scoped>
.login-container {
    position: fixed;
    top: 0;
    left: 0;
    width: 100vw;
    height: 100vh;
    display: flex;
    justify-content: center;
    align-items: center;
    margin: 0;
    padding: 24px;
    background-color: #0f0a15;
    color: white;
    overflow-y: auto;
    z-index: 9999;
}

/* Ambient Glows */
.bg-glow {
    position: fixed;
    width: 600px;
    height: 600px;
    border-radius: 50%;
    filter: blur(110px);
    opacity: 0.16;
    pointer-events: none;
}
.pink-glow { background: #ff7eb3; top: -120px; left: -120px; }
.cyan-glow { background: #7afcff; bottom: -120px; right: -120px; }

.login-shell {
    display: grid;
    grid-template-columns: 1fr 360px;
    gap: 28px;
    width: 100%;
    max-width: 880px;
    padding: 32px;
    border-radius: 24px;
    background: rgba(24, 17, 36, 0.82);
    backdrop-filter: blur(22px);
    border: 1px solid rgba(255, 255, 255, 0.1);
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
    z-index: 10;
    animation: fadeIn 0.45s ease-out;
}

@media (max-width: 820px) {
    .login-container {
        align-items: flex-start;
    }
    .login-shell {
        grid-template-columns: 1fr;
        max-width: 460px;
        padding: 24px;
    }
}

.login-card {
    padding: 0.5rem 0.75rem 0.5rem 0;
    width: 100%;
    border-right: 1px solid rgba(255, 255, 255, 0.08);
}

@media (max-width: 820px) {
    .login-card {
        padding: 0 0 20px 0;
        border-right: none;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }
}

@keyframes fadeIn {
    from { opacity: 0; transform: translateY(16px); }
    to { opacity: 1; transform: translateY(0); }
}

.logo-header {
    text-align: center;
    margin-bottom: 2rem;
}

.login-logo {
    width: 72px;
    height: 72px;
    object-fit: contain;
    margin-bottom: 0.9rem;
    border-radius: 16px;
    box-shadow: 0 0 20px rgba(255, 126, 179, 0.2);
}

h1 {
    font-size: 1.85rem;
    font-weight: 800;
    margin: 0;
    background: linear-gradient(to right, #fff, #b0b9c3);
    background-clip: text;
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    text-transform: uppercase;
    letter-spacing: 1px;
}

.subtitle {
    color: #b0b9c3;
    margin-top: 0.4rem;
    font-size: 0.95rem;
}

.form-group {
    margin-bottom: 1.1rem;
}

.input-wrapper {
    position: relative;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 12px;
    transition: all 0.3s ease;
}

.input-wrapper:focus-within {
    background: rgba(255, 255, 255, 0.1);
    border-color: #ff7eb3;
    box-shadow: 0 0 15px rgba(255, 126, 179, 0.15);
}

.input-icon {
    position: absolute;
    left: 16px;
    top: 50%;
    transform: translateY(-50%);
    color: #b0b9c3;
    font-size: 1rem;
    transition: color 0.3s;
}

.input-wrapper:focus-within .input-icon {
    color: #ff7eb3;
}

input {
    width: 100%;
    padding: 15px 44px;
    background: transparent;
    border: none;
    color: white;
    font-size: 0.98rem;
    outline: none;
    box-sizing: border-box;
}

.toggle-password {
    position: absolute;
    right: 12px;
    top: 50%;
    transform: translateY(-50%);
    background: none;
    border: none;
    color: #b0b9c3;
    cursor: pointer;
    padding: 4px;
    transition: color 0.3s;
}

.toggle-password:hover {
    color: #ff7eb3;
}

input::placeholder {
    color: rgba(255, 255, 255, 0.3);
}

.options-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 1.2rem;
}

.remember-me {
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
    font-size: 0.9rem;
    color: #b0b9c3;
    user-select: none;
}

.remember-me input[type="checkbox"] {
    width: 16px;
    height: 16px;
    padding: 0;
    accent-color: #ff7eb3;
    cursor: pointer;
}

.forgot-password {
    color: #b0b9c3;
    text-decoration: none;
    font-size: 0.9rem;
    transition: color 0.2s;
}

.forgot-password:hover {
    color: #ff7eb3;
}

.btn-primary {
    width: 100%;
    padding: 15px;
    background: linear-gradient(45deg, #ff7eb3, #ff758c);
    color: white;
    border: none;
    border-radius: 12px;
    font-weight: 800;
    font-size: 1rem;
    cursor: pointer;
    transition: all 0.3s;
    text-transform: uppercase;
    letter-spacing: 1px;
    margin-top: 0.5rem;
    box-shadow: 0 4px 15px rgba(255, 118, 136, 0.3);
}

.btn-primary:hover:not(:disabled) {
    transform: translateY(-2px);
    box-shadow: 0 8px 25px rgba(255, 118, 136, 0.5);
}

.btn-primary:disabled {
    opacity: 0.7;
    cursor: not-allowed;
    filter: grayscale(0.5);
}

.register-link {
    margin-top: 1.6rem;
    text-align: center;
    color: #b0b9c3;
    font-size: 0.9rem;
}

.register-link a {
    color: #7afcff;
    text-decoration: none;
    font-weight: 600;
    margin-left: 5px;
    transition: color 0.2s;
}

.register-link a:hover {
    color: #ff7eb3;
    text-shadow: 0 0 10px rgba(255, 126, 179, 0.5);
}

.error-msg {
    background: rgba(255, 71, 87, 0.1);
    border: 1px solid rgba(255, 71, 87, 0.3);
    color: #ff4757;
    padding: 10px 12px;
    border-radius: 8px;
    margin-bottom: 1rem;
    font-size: 0.85rem;
    display: flex;
    align-items: center;
    gap: 8px;
}

/* Quick Auth Panel */
.quick-auth-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 0.5rem 0 0.5rem 0.25rem;
}

.quick-auth-header {
    text-align: center;
    margin-bottom: 14px;
}

.mobile-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.75rem;
    font-weight: 700;
    letter-spacing: 0.6px;
    text-transform: uppercase;
    color: #7afcff;
    background: rgba(122, 252, 255, 0.1);
    border: 1px solid rgba(122, 252, 255, 0.28);
    padding: 4px 10px;
    border-radius: 999px;
    margin-bottom: 8px;
}

.quick-auth-header h2 {
    margin: 0;
    font-size: 1.2rem;
    font-weight: 700;
    color: #ffffff;
}

.quick-tabs {
    display: flex;
    gap: 8px;
    width: 100%;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 12px;
    padding: 4px;
    margin-bottom: 18px;
}

.quick-tab-btn {
    flex: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 9px 10px;
    border-radius: 9px;
    border: none;
    background: transparent;
    color: #b0b9c3;
    font-weight: 600;
    font-size: 0.85rem;
    cursor: pointer;
    transition: all 0.2s ease;
}

.quick-tab-btn.active {
    background: linear-gradient(135deg, rgba(255, 126, 179, 0.25), rgba(122, 252, 255, 0.16));
    color: #ffffff;
    box-shadow: 0 0 12px rgba(255, 126, 179, 0.2);
}

.qr-panel-body {
    width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
}

.qr-frame {
    position: relative;
    width: 204px;
    height: 204px;
    border-radius: 18px;
    background: #ffffff;
    padding: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 0 28px rgba(122, 252, 255, 0.18);
    border: 2px solid rgba(122, 252, 255, 0.4);
    overflow: hidden;
}

.qr-frame.scanned {
    border-color: #ff7eb3;
    box-shadow: 0 0 28px rgba(255, 126, 179, 0.35);
}

.qr-frame.expired,
.qr-frame.rejected,
.qr-frame.error {
    background: rgba(15, 10, 21, 0.85);
    border-color: rgba(255, 255, 255, 0.15);
}

.qr-image {
    width: 184px;
    height: 184px;
    display: block;
}

.qr-placeholder,
.qr-overlay-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: #b0b9c3;
    font-size: 1.5rem;
}

.qr-scanned-overlay {
    position: absolute;
    inset: 0;
    background: rgba(15, 10, 21, 0.88);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: #ff7eb3;
    font-size: 0.85rem;
    font-weight: 700;
    text-align: center;
    padding: 12px;
}

.qr-scanned-overlay i {
    font-size: 1.8rem;
}

.btn-refresh-qr {
    background: linear-gradient(45deg, #ff7eb3, #ff758c);
    border: none;
    color: #ffffff;
    font-weight: 700;
    font-size: 0.8rem;
    padding: 8px 14px;
    border-radius: 10px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 6px;
}

.qr-status-pill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 6px 12px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.08);
    font-size: 0.8rem;
    color: #d6d0e4;
}

.qr-status-pill .status-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #7afcff;
    box-shadow: 0 0 8px #7afcff;
}

.qr-status-pill.scanned .status-dot,
.qr-status-pill.approved .status-dot {
    background: #2ecc71;
    box-shadow: 0 0 8px #2ecc71;
}

.qr-status-pill.rejected .status-dot,
.qr-status-pill.error .status-dot,
.qr-status-pill.expired .status-dot {
    background: #ff4757;
    box-shadow: none;
}

.qr-timer {
    color: #7afcff;
    font-family: monospace;
    font-weight: 700;
}

.pairing-code-box {
    width: 100%;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.09);
    border-radius: 14px;
    padding: 10px 14px;
    text-align: center;
}

.pairing-label {
    display: block;
    font-size: 0.74rem;
    color: #a39bb3;
    margin-bottom: 4px;
}

.pairing-code-value {
    font-family: monospace;
    font-size: 1.45rem;
    font-weight: 800;
    letter-spacing: 3px;
    color: #ff7eb3;
    text-shadow: 0 0 12px rgba(255, 126, 179, 0.35);
}

/* 3-3 Quick Code Entry */
.three-three-panel {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 16px;
}

.three-three-desc {
    margin: 0;
    font-size: 0.85rem;
    line-height: 1.45;
    color: #b0b9c3;
    text-align: center;
}

.three-three-form {
    display: flex;
    flex-direction: column;
    gap: 14px;
}

.three-three-inputs {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
}

.digit-group {
    display: flex;
    gap: 5px;
}

.digit-box {
    width: 40px;
    height: 50px;
    padding: 0;
    text-align: center;
    font-family: monospace;
    font-size: 1.35rem;
    font-weight: 800;
    border-radius: 10px;
    background: rgba(14, 9, 20, 0.85);
    border: 1.5px solid rgba(255, 255, 255, 0.14);
    color: #ffffff;
    transition: all 0.2s ease;
}

.digit-box:focus {
    border-color: #7afcff;
    box-shadow: 0 0 14px rgba(122, 252, 255, 0.3);
}

.digit-box.filled {
    border-color: rgba(255, 126, 179, 0.6);
    color: #ff7eb3;
}

.three-three-sep {
    color: #7afcff;
    font-weight: 800;
    font-size: 1.2rem;
}

.btn-quick-submit {
    width: 100%;
    padding: 13px;
    border-radius: 12px;
    border: 1px solid rgba(122, 252, 255, 0.35);
    background: linear-gradient(135deg, rgba(122, 252, 255, 0.2), rgba(255, 126, 179, 0.25));
    color: #ffffff;
    font-weight: 800;
    font-size: 0.9rem;
    letter-spacing: 0.8px;
    cursor: pointer;
    transition: all 0.2s ease;
}

.btn-quick-submit:hover:not(:disabled) {
    border-color: #ff7eb3;
    box-shadow: 0 0 18px rgba(255, 126, 179, 0.35);
}

.btn-quick-submit:disabled {
    opacity: 0.45;
    cursor: not-allowed;
}
</style>
