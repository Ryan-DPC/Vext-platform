import axios from 'axios'
import { useUserStore } from '../stores/userStore'
import { clearSession, getAccessToken, getFreshAccessToken, refreshAccessToken } from './authSession'

const getBaseURL = () => {
    // If VITE_API_URL is explicitly set and not pointing to old render domain
    if (import.meta.env.VITE_API_URL && !import.meta.env.VITE_API_URL.includes('onrender.com')) {
        return `${import.meta.env.VITE_API_URL}/api`
    }

    // Default to VPS 24/7 Production Backend
    return 'https://hoopslive.ch/vext/api'
}

axios.defaults.baseURL = getBaseURL()
axios.defaults.headers.common['Content-Type'] = 'application/json'

let isHandlingUnauthorized = false

function redactSensitive(data: unknown): unknown {
    if (!data || typeof data !== 'object' || data instanceof FormData) return data
    const clone: Record<string, unknown> = { ...(data as Record<string, unknown>) }
    for (const key of ['password', 'currentPassword', 'newPassword', 'confirmPassword', 'token', 'refreshToken']) {
        if (key in clone) clone[key] = '[REDACTED]'
    }
    return clone
}

// Request interceptor - automatically add Authorization header
const AUTH_ROUTES_WITHOUT_TOKEN = ['/auth/login', '/auth/refresh', '/auth/logout', '/auth/register']

const isPublicAuthRoute = (url?: string) => AUTH_ROUTES_WITHOUT_TOKEN.some((route) => url?.includes(route))

axios.interceptors.request.use(
    async (config) => {
        const token = isPublicAuthRoute(config.url) ? getAccessToken() : await getFreshAccessToken()
        if (token) {
            config.headers.Authorization = `Bearer ${token}`
        }

        // Log requests in development
        if (import.meta.env.DEV) {
            console.log(`📤 ${config.method?.toUpperCase()} ${config.url}`, config.data ? redactSensitive(config.data) : '')
        }

        return config
    },
    (error) => {
        console.error('❌ Request error:', error)
        return Promise.reject(error)
    }
)

// Response interceptor - handle errors globally
axios.interceptors.response.use(
    (response) => {
        // Log successful responses in development
        if (import.meta.env.DEV) {
            console.log(`✅ ${response.config.method?.toUpperCase()} ${response.config.url}`, response.data)
        }
        return response
    },
    async (error) => {
        // Expired access token: renew it once and replay the request.
        const original = error.config
        if (error.response?.status === 401 && original && !original._retriedAfterRefresh && !isPublicAuthRoute(original.url)) {
            original._retriedAfterRefresh = true
            const token = await refreshAccessToken()
            if (token) {
                original.headers = { ...(original.headers ?? {}), Authorization: `Bearer ${token}` }
                return axios(original)
            }
        }

        // Handle 401 Unauthorized - logout cleanly to reset Pinia state and stop pollers
        if (error.response?.status === 401 && !isPublicAuthRoute(error.config?.url)) {
            console.warn('⚠️ Unauthorized access, redirecting to login...')
            if (!isHandlingUnauthorized) {
                isHandlingUnauthorized = true
                try {
                    useUserStore().logout()
                } catch {
                    clearSession()
                    if (window.location.hash !== '#/login') {
                        window.location.hash = '#/login'
                    }
                } finally {
                    setTimeout(() => {
                        isHandlingUnauthorized = false
                    }, 0)
                }
            }
        }

        // Log detailed error information
        console.error('❌ API Error:', {
            url: error.config?.url,
            method: error.config?.method,
            status: error.response?.status,
            message: error.response?.data?.message || error.message,
            data: error.response?.data
        })

        return Promise.reject(error)
    }
)

export default axios
