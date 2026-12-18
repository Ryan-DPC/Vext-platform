import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises, VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import axios from 'axios'
import QRCode from 'qrcode'
import Login from './Login.vue'
import { useUserStore } from '../stores/userStore'

const pushMock = vi.fn()

vi.mock('vue-router', () => ({
    useRouter: () => ({ push: pushMock })
}))

vi.mock('axios', () => ({
    default: {
        post: vi.fn(),
        get: vi.fn(),
        put: vi.fn(),
        defaults: { headers: { common: {} } },
        interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } }
    }
}))

vi.mock('qrcode', () => ({
    default: {
        toString: vi.fn().mockResolvedValue('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
    }
}))

vi.mock('../services/socket', () => ({
    socketService: {
        isConnected: false,
        connect: vi.fn(),
        disconnect: vi.fn()
    }
}))

describe('Login.vue (QR Quick Auth)', () => {
    let wrapper: VueWrapper<any> | null = null

    beforeEach(() => {
        setActivePinia(createPinia())
        vi.useFakeTimers()
        vi.clearAllMocks()
    })

    afterEach(() => {
        if (wrapper) {
            wrapper.unmount()
            wrapper = null
        }
        vi.useRealTimers()
    })

    const mountLogin = () => {
        wrapper = mount(Login, {
            global: {
                stubs: {
                    'router-link': { template: '<a><slot /></a>' }
                }
            }
        })
        return wrapper
    }

    it('creates a QR session on mount and shows only the QR code, with no code yet', async () => {
        vi.mocked(axios.post).mockResolvedValueOnce({
            data: {
                success: true,
                challengeId: 'chal-123',
                pollSecret: 'secret-123',
                qrPayload: 'vext://qr-login?c=chal-123',
                expiresIn: 180
            }
        })

        const w = mountLogin()
        await flushPromises()

        expect(axios.post).toHaveBeenCalledWith(
            '/auth/qr/session',
            expect.objectContaining({ deviceName: expect.any(String), platform: expect.any(String) })
        )
        expect(QRCode.toString).toHaveBeenCalledWith('vext://qr-login?c=chal-123', expect.any(Object))

        const img = w.find('img.qr-image')
        expect(img.exists()).toBe(true)
        expect(img.attributes('src')).toContain('data:image/svg+xml')
        expect(w.find('[data-testid="desktop-verification-code"]').exists()).toBe(false)
    })

    it('replaces the QR code with the number to type on the phone once it is scanned', async () => {
        vi.mocked(axios.post)
            .mockResolvedValueOnce({
                data: {
                    success: true,
                    challengeId: 'chal-5',
                    pollSecret: 'sec-5',
                    qrPayload: 'vext://qr-login?c=chal-5',
                    expiresIn: 180
                }
            })
            .mockResolvedValueOnce({
                data: { success: true, status: 'scanned', verificationCode: '482915', formattedCode: '482 - 915' }
            })

        const w = mountLogin()
        await flushPromises()
        await vi.advanceTimersByTimeAsync(2000)
        await flushPromises()

        expect(w.find('img.qr-image').exists()).toBe(false)
        expect(w.find('[data-testid="desktop-verification-code"]').text()).toBe('482 - 915')
        expect(w.text()).toContain('passkey')
    })

    it('silently renews an expired QR code without a countdown, badge or loading state', async () => {
        vi.mocked(axios.post)
            .mockResolvedValueOnce({
                data: { success: true, challengeId: 'chal-a', pollSecret: 'sec-a', qrPayload: 'vext://qr-login?c=chal-a', expiresIn: 60 }
            })
            .mockResolvedValueOnce({ data: { success: true, status: 'expired' } })
            .mockResolvedValueOnce({
                data: { success: true, challengeId: 'chal-b', pollSecret: 'sec-b', qrPayload: 'vext://qr-login?c=chal-b', expiresIn: 60 }
            })
            .mockResolvedValue({ data: { success: true, status: 'pending' } })

        const w = mountLogin()
        await flushPromises()

        expect(w.find('.mobile-badge').exists()).toBe(false)
        expect(w.find('.qr-timer').exists()).toBe(false)
        expect(w.text()).not.toMatch(/\d:\d{2}/)

        await vi.advanceTimersByTimeAsync(2000)
        await flushPromises()

        expect(axios.post).toHaveBeenNthCalledWith(3, '/auth/qr/session', expect.any(Object))
        expect(QRCode.toString).toHaveBeenLastCalledWith('vext://qr-login?c=chal-b', expect.any(Object))
        expect(w.find('img.qr-image').exists()).toBe(true)
        expect(w.find('.btn-refresh-qr').exists()).toBe(false)

        await vi.advanceTimersByTimeAsync(2000)
        await flushPromises()
        expect(axios.post).toHaveBeenLastCalledWith('/auth/qr/poll', { challengeId: 'chal-b', pollSecret: 'sec-b' })
    })

    it('never shows an empty number box when the server sends no number', async () => {
        vi.mocked(axios.post)
            .mockResolvedValueOnce({
                data: { success: true, challengeId: 'chal-6', pollSecret: 'sec-6', qrPayload: 'vext://qr-login?c=chal-6', expiresIn: 60 }
            })
            .mockResolvedValueOnce({ data: { success: true, status: 'scanned' } })

        const w = mountLogin()
        await flushPromises()
        await vi.advanceTimersByTimeAsync(2000)
        await flushPromises()

        expect(w.find('[data-testid="desktop-verification-code"]').exists()).toBe(false)
        expect(w.find('[data-testid="desktop-verification-pending"]').exists()).toBe(true)
    })

    it('polls QR status and logs in + redirects to /home when approved', async () => {
        const userStore = useUserStore()
        const loginWithTokenSpy = vi.spyOn(userStore, 'loginWithToken').mockResolvedValue(undefined)

        vi.mocked(axios.post)
            .mockResolvedValueOnce({
                data: {
                    success: true,
                    challengeId: 'chal-1',
                    pollSecret: 'sec-1',
                    qrPayload: 'vext://qr-login?c=chal-1',
                    expiresIn: 180
                }
            })
            .mockResolvedValueOnce({
                data: {
                    success: true,
                    status: 'approved',
                    token: 'jwt-qr-token',
                    refreshToken: 'refresh-qr-token',
                    user: { id: 'u1', username: 'Ryan#0001' }
                }
            })

        mountLogin()
        await flushPromises()

        await vi.advanceTimersByTimeAsync(2000)
        await flushPromises()

        expect(axios.post).toHaveBeenCalledWith('/auth/qr/poll', {
            challengeId: 'chal-1',
            pollSecret: 'sec-1'
        })
        expect(loginWithTokenSpy).toHaveBeenCalledWith('jwt-qr-token', false, {
            id: 'u1',
            username: 'Ryan#0001'
        }, 'refresh-qr-token')
        expect(pushMock).toHaveBeenCalledWith('/home')
    })

    it('has no phone -> desktop code entry any more', async () => {
        vi.mocked(axios.post).mockResolvedValueOnce({
            data: {
                success: true,
                challengeId: 'chal-2',
                pollSecret: 'sec-2',
                qrPayload: 'vext://qr-login?c=chal-2',
                expiresIn: 180
            }
        })

        const w = mountLogin()
        await flushPromises()

        expect(w.findAll('.quick-tab-btn')).toHaveLength(0)
        expect(w.find('.three-three-inputs').exists()).toBe(false)
        expect(w.find('[data-testid="desktop-verification-code"]').exists()).toBe(false)
    })

    it('sends an unverified account to the wait-for-link screen without secrets in the URL', async () => {
        const userStore = useUserStore()
        vi.spyOn(userStore, 'login').mockRejectedValue({
            response: {
                status: 403,
                data: {
                    success: false,
                    requiresVerification: true,
                    email: 'ryan@example.com',
                    verificationId: 'a'.repeat(24),
                    pollSecret: 'poll-secret'
                }
            }
        })
        vi.mocked(axios.post).mockResolvedValueOnce({
            data: {
                success: true,
                challengeId: 'chal-4',
                pollSecret: 'sec-4',
                qrPayload: 'vext://qr-login?c=chal-4',
                expiresIn: 180
            }
        })

        const w = mountLogin()
        await flushPromises()
        await w.find('input[name="username"]').setValue('Ryan')
        await w.find('input[name="password"]').setValue('secret123')
        await w.find('form').trigger('submit.prevent')
        await flushPromises()

        expect(pushMock).toHaveBeenCalledWith({ path: '/verify-email', query: { email: 'ryan@example.com' } })
        const stored = JSON.parse(sessionStorage.getItem('vext.pendingVerification') || '{}')
        expect(stored.pollSecret).toBe('poll-secret')
        expect(stored.verificationId).toBe('a'.repeat(24))
    })

    it('preserves classic username/password login flow', async () => {
        const userStore = useUserStore()
        const loginSpy = vi.spyOn(userStore, 'login').mockResolvedValue(undefined)

        vi.mocked(axios.post).mockResolvedValueOnce({
            data: {
                success: true,
                challengeId: 'chal-3',
                pollSecret: 'sec-3',
                qrPayload: 'vext://qr-login?c=chal-3',
                expiresIn: 180
            }
        })

        const w = mountLogin()
        await flushPromises()

        await w.find('input[name="username"]').setValue('Ryan#0001')
        await w.find('input[name="password"]').setValue('secret123')
        await w.find('form').trigger('submit.prevent')
        await flushPromises()

        expect(loginSpy).toHaveBeenCalledWith('Ryan#0001', 'secret123', false)
        expect(pushMock).toHaveBeenCalledWith('/home')
    })
})
