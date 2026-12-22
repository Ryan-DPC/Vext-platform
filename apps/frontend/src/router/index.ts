import { createRouter, createWebHashHistory } from 'vue-router'
import { useUserStore } from '../stores/userStore'
import MainLayout from '../components/MainLayout.vue'
import { clearSession, getAccessToken } from '../utils/authSession'

const router = createRouter({
    history: createWebHashHistory(),
    routes: [
        {
            path: '/login',
            name: 'login',
            component: () => import('../views/Login.vue')
        },
        {
            path: '/register',
            name: 'register',
            component: () => import('../views/Register.vue')
        },
        {
            path: '/verify-email',
            name: 'verify-email',
            component: () => import('../views/VerifyCode.vue')
        },
        {
            path: '/forgot-password',
            name: 'forgot-password',
            component: () => import('../views/ForgotPassword.vue')
        },
        {
            path: '/reset-password',
            name: 'reset-password',
            component: () => import('../views/ResetPassword.vue')
        },
        {
            path: '/api/auth/github/callback',
            name: 'auth-callback',
            component: () => import('../views/AuthCallback.vue')
        },
        {
            path: '/',
            component: MainLayout,
            children: [
                {
                    path: '',
                    redirect: '/home'
                },
                {
                    path: 'home',
                    name: 'home',
                    component: () => import('../views/Home.vue'),
                    meta: { requiresAuth: true }
                },
                {
                    path: 'library',
                    name: 'library',
                    component: () => import('../views/Library.vue'),
                    meta: { requiresAuth: true }
                },
                {
                    path: 'marketplace',
                    name: 'marketplace',
                    component: () => import('../views/Marketplace.vue'),
                    meta: { requiresAuth: true }
                },
                {
                    path: 'store',
                    name: 'store',
                    component: () => import('../views/Store.vue'),
                    meta: { requiresAuth: true }
                },
                {
                    path: 'social',
                    name: 'social',
                    component: () => import('../views/Social.vue'),
                    meta: { requiresAuth: true }
                },
                {
                    path: 'groups/invite/:token',
                    name: 'group-invite',
                    component: () => import('../views/GroupInvite.vue'),
                    meta: { requiresAuth: true }
                },
                {
                    path: 'profile',
                    name: 'profile',
                    component: () => import('../views/Profile.vue'),
                    meta: { requiresAuth: true }
                },
                {
                    path: 'profile/:userId',
                    name: 'user-profile',
                    component: () => import('../views/UserProfile.vue'),
                    meta: { requiresAuth: true }
                },
                {
                    path: 'chat/:friendId',
                    name: 'chat',
                    component: () => import('../views/Chat.vue'),
                    meta: { requiresAuth: true }
                },
                {
                    path: 'admin',
                    name: 'admin',
                    component: () => import('../views/Admin.vue'),
                    meta: { requiresAuth: true, requiresAdmin: true }
                },
                {
                    path: 'games/details/:id',
                    name: 'game-details',
                    component: () => import('../views/GameDetails.vue'),
                    meta: { requiresAuth: true }
                },
                {
                    path: 'terms',
                    name: 'terms',
                    component: () => import('../views/Terms.vue')
                },
                {
                    path: 'privacy',
                    name: 'privacy',
                    component: () => import('../views/Privacy.vue')
                },
                {
                    path: 'settings',
                    name: 'settings',
                    component: () => import('../views/Settings.vue'),
                    meta: { requiresAuth: true }
                },
                {
                    path: 'wallet',
                    name: 'wallet',
                    component: () => import('../views/Wallet.vue'),
                    meta: { requiresAuth: true }
                }
            ]
        }
    ]
})

router.beforeEach(async (to, _from, next) => {
    const userStore = useUserStore()

    // En mode dev local, on injecte un profil mock pour pouvoir tester l'interface directement
    if (import.meta.env.DEV && !userStore.isAuthenticated && !localStorage.getItem('token')) {
        userStore.user = { id: 'dev-user', username: 'Ryan-DPC', email: 'ryan@vext.io', isAdmin: true }
        userStore.isAuthenticated = true
        localStorage.setItem('token', 'dev-local-token')
    }

    // Check if we have a token but not authenticated yet
    const token = getAccessToken()
    if (token && !userStore.isAuthenticated) {
        // Token exists, try to fetch profile
        try {
            await userStore.fetchProfile()
        } catch (error: any) {
            // Only a rejected token ends the session. A network error or a server restarting
            // during a deploy must not sign the user out.
            const status = error?.response?.status
            if (status === 401 || status === 403) {
                clearSession()
            }
        }
    }

    // If going to login/register/verify-email, check auth state
    if (to.path === '/login' || to.path === '/register' || to.path === '/verify-email') {
        if (userStore.isAuthenticated) {
            next('/home')
        } else {
            next()
        }
        return
    }

    if (to.meta.requiresAuth && !userStore.isAuthenticated) {
        next('/login')
    } else if (to.meta.requiresAdmin && !userStore.user?.isAdmin) {
        // Redirect non-admin users trying to access admin page
        next('/home')
    } else {
        next()
    }
})

router.onError((err, to) => {
    const msg = String(err?.message || err || '')
    if (/Failed to fetch dynamically imported module|Importing a module script failed/i.test(msg)) {
        const key = 'vext_chunk_reload'
        if (!sessionStorage.getItem(key)) {
            sessionStorage.setItem(key, to?.fullPath || '1')
            window.location.reload()
        }
    }
})

export default router
