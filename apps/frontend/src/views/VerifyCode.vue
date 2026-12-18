<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useUserStore } from '../stores/userStore'
import axios from 'axios'
import {
    clearPendingVerification,
    loadPendingVerification,
    type PendingVerification
} from '../utils/pendingVerification'

type WaitState = 'waiting' | 'signing-in' | 'expired' | 'manual'

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()

const email = ref(String(route.query.email || ''))
const pending = ref<PendingVerification | null>(null)
const state = ref<WaitState>('waiting')
const error = ref('')
const successMessage = ref('')
const isResending = ref(false)
const resendCooldown = ref(0)

let pollTimer: ReturnType<typeof setInterval> | null = null
let cooldownTimer: ReturnType<typeof setInterval> | null = null
let polling = false

const canWait = computed(() => Boolean(pending.value?.verificationId && pending.value?.pollSecret))

const stopPolling = () => {
    if (pollTimer !== null) {
        clearInterval(pollTimer)
        pollTimer = null
    }
}

const startResendTimer = (seconds: number) => {
    resendCooldown.value = seconds
    if (cooldownTimer !== null) clearInterval(cooldownTimer)
    cooldownTimer = setInterval(() => {
        if (resendCooldown.value > 0) {
            resendCooldown.value--
        } else if (cooldownTimer !== null) {
            clearInterval(cooldownTimer)
            cooldownTimer = null
        }
    }, 1000)
}

const checkStatus = async () => {
    if (polling || !pending.value?.verificationId || !pending.value?.pollSecret) return
    polling = true
    try {
        const res = await axios.post('/auth/verification-status', {
            verificationId: pending.value.verificationId,
            pollSecret: pending.value.pollSecret
        })
        const status = res.data?.status
        if (status === 'verified' && res.data?.token) {
            stopPolling()
            state.value = 'signing-in'
            clearPendingVerification()
            await userStore.loginWithToken(res.data.token, pending.value.remember ?? true, res.data.user, res.data.refreshToken)
            router.push('/home')
        } else if (status === 'expired') {
            stopPolling()
            state.value = 'expired'
        } else if (status === 'claimed') {
            // Already used to sign in somewhere: the account is verified, a normal login works.
            stopPolling()
            clearPendingVerification()
            router.push('/login')
        }
    } catch (e: any) {
        if (e.response?.status === 404) {
            stopPolling()
            state.value = 'manual'
        }
        // Network blips: keep waiting.
    } finally {
        polling = false
    }
}

onMounted(() => {
    if (!email.value) {
        router.push('/login')
        return
    }
    pending.value = loadPendingVerification(email.value)
    if (canWait.value) {
        pollTimer = setInterval(() => void checkStatus(), 3000)
        void checkStatus()
    } else {
        state.value = 'manual'
    }
    startResendTimer(60)
})

onUnmounted(() => {
    stopPolling()
    if (cooldownTimer !== null) clearInterval(cooldownTimer)
})

const handleResend = async () => {
    if (resendCooldown.value > 0 || isResending.value) return

    error.value = ''
    successMessage.value = ''
    isResending.value = true
    try {
        const res = await axios.post('/auth/resend-code', { email: email.value, purpose: 'email_verify' })
        if (res.data?.alreadyVerified) {
            successMessage.value = 'Votre adresse est déjà confirmée.'
            if (!canWait.value) router.push('/login')
            return
        }
        successMessage.value = res.data?.message || 'Un nouveau lien vous a été envoyé.'
        startResendTimer(60)
    } catch (e: any) {
        error.value = e.response?.data?.message || 'Impossible d\'envoyer un nouveau lien.'
    } finally {
        isResending.value = false
    }
}
</script>

<template>
    <div class="verify-container">
        <div class="bg-glow pink-glow"></div>
        <div class="bg-glow cyan-glow"></div>

        <div class="verify-card">
            <div class="logo-header">
                <img src="@/assets/images/logo.png" alt="VEXT" class="verify-logo" />
                <h1>Confirmez votre adresse e-mail</h1>
                <p class="subtitle">
                    Nous avons envoyé un lien de confirmation à :<br>
                    <span class="user-email">{{ email }}</span>
                </p>
            </div>

            <div v-if="error" class="alert-box error-box">
                <i class="fas fa-exclamation-triangle"></i>
                <span>{{ error }}</span>
            </div>

            <div v-if="successMessage" class="alert-box success-box">
                <i class="fas fa-check-circle"></i>
                <span>{{ successMessage }}</span>
            </div>

            <div class="wait-box" data-testid="verify-wait-state" :class="state">
                <template v-if="state === 'waiting'">
                    <i class="fas fa-envelope-open-text wait-icon"></i>
                    <p>Ouvrez l'e-mail et appuyez sur <strong>« Confirmer mon adresse »</strong>.</p>
                    <p class="wait-hint"><i class="fas fa-spinner fa-spin"></i> Cette page se connecte toute seule dès que c'est fait, même si vous ouvrez l'e-mail sur un autre appareil.</p>
                </template>
                <template v-else-if="state === 'signing-in'">
                    <i class="fas fa-check-circle wait-icon ok"></i>
                    <p>Adresse confirmée ! Connexion...</p>
                </template>
                <template v-else-if="state === 'expired'">
                    <i class="fas fa-clock wait-icon"></i>
                    <p>Le lien a expiré. Reconnectez-vous pour en recevoir un nouveau.</p>
                </template>
                <template v-else>
                    <i class="fas fa-envelope wait-icon"></i>
                    <p>Après avoir confirmé votre adresse depuis l'e-mail, reconnectez-vous avec votre mot de passe.</p>
                </template>
            </div>

            <div class="resend-section">
                <p>Vous n'avez pas reçu l'e-mail ? Pensez à vérifier vos spams.</p>
                <button
                    type="button"
                    class="btn-resend"
                    :disabled="resendCooldown > 0 || isResending"
                    @click="handleResend"
                >
                    <span v-if="resendCooldown > 0">Renvoyer le lien ({{ resendCooldown }}s)</span>
                    <span v-else><i class="fas fa-redo"></i> Renvoyer le lien</span>
                </button>
            </div>

            <div class="footer-links">
                <router-link to="/login" class="back-link">
                    <i class="fas fa-arrow-left"></i> Retour à la connexion
                </router-link>
            </div>
        </div>
    </div>
</template>

<style scoped>
.verify-container {
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    background-color: #0c0812;
    position: relative;
    overflow: hidden;
    padding: 20px;
}

.bg-glow {
    position: absolute;
    width: 450px;
    height: 450px;
    border-radius: 50%;
    filter: blur(120px);
    opacity: 0.15;
    pointer-events: none;
}

.pink-glow {
    top: 15%;
    left: 20%;
    background: radial-gradient(circle, #ff758f 0%, rgba(255, 117, 143, 0) 70%);
}

.cyan-glow {
    bottom: 15%;
    right: 20%;
    background: radial-gradient(circle, #70d6ff 0%, rgba(112, 214, 255, 0) 70%);
}

.verify-card {
    background: rgba(22, 15, 33, 0.85);
    backdrop-filter: blur(20px);
    border: 1px solid rgba(255, 117, 143, 0.2);
    border-radius: 24px;
    padding: 44px 36px;
    width: 100%;
    max-width: 480px;
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.6);
    position: relative;
    z-index: 10;
    text-align: center;
}

.logo-header {
    margin-bottom: 28px;
}

.verify-logo {
    width: 64px;
    height: 64px;
    margin-bottom: 16px;
    filter: drop-shadow(0 4px 16px rgba(255, 117, 143, 0.4));
}

h1 {
    font-size: 24px;
    font-weight: 800;
    color: #ffffff;
    margin: 0 0 8px 0;
}

.subtitle {
    color: #a39bb3;
    font-size: 14px;
    line-height: 1.5;
    margin: 0;
}

.user-email {
    color: #ff758f;
    font-weight: 600;
}

.alert-box {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 16px;
    border-radius: 12px;
    font-size: 13px;
    margin-bottom: 20px;
    text-align: left;
}

.error-box {
    background: rgba(255, 75, 100, 0.12);
    border: 1px solid rgba(255, 75, 100, 0.3);
    color: #ff6b81;
}

.success-box {
    background: rgba(46, 213, 115, 0.12);
    border: 1px solid rgba(46, 213, 115, 0.3);
    color: #2ed573;
}

.resend-section {
    border-top: 1px solid rgba(255, 255, 255, 0.06);
    padding-top: 20px;
    margin-bottom: 20px;
}

.resend-section p {
    color: #7b738c;
    font-size: 13px;
    margin: 0 0 8px 0;
}

.btn-resend {
    background: transparent;
    border: none;
    color: #70d6ff;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    transition: color 0.2s ease;
}

.btn-resend:hover:not(:disabled) {
    color: #a0e4ff;
    text-decoration: underline;
}

.btn-resend:disabled {
    color: #554e63;
    cursor: not-allowed;
    text-decoration: none;
}

.footer-links {
    margin-top: 10px;
}

.back-link {
    color: #8c829e;
    font-size: 13px;
    text-decoration: none;
    transition: color 0.2s ease;
    display: inline-flex;
    align-items: center;
    gap: 6px;
}

.back-link:hover {
    color: #ffffff;
}
.wait-box {
    background: rgba(14, 9, 20, 0.6);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 16px;
    padding: 24px 20px;
    margin: 8px 0 24px;
    color: #d9d2e6;
    font-size: 14px;
    line-height: 1.55;
}

.wait-box p {
    margin: 0 0 8px;
}

.wait-icon {
    font-size: 34px;
    color: #ff758f;
    margin-bottom: 12px;
}

.wait-icon.ok {
    color: #2ed573;
}

.wait-hint {
    color: #8c829e;
    font-size: 12.5px;
}
</style>
