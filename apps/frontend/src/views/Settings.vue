<script setup lang="ts">
import { ref, reactive, watch, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useUserStore } from '../stores/userStore'
import { useGameStore } from '../stores/gameStore'
import { useThemeStore } from '../stores/themeStore' // Import Theme Store
import { useUpdaterStore } from '../stores/updaterStore'
import axios from 'axios'
import tauriAPI, { type DriveInfo } from '../tauri-adapter'
import { getLibraries, getDefaultLibrary, addLibrary, removeLibrary, setDefaultLibrary } from '../utils/vextLibraries'
import InstallPathSelector from '../components/InstallPathSelector.vue'
import logoImage from '@/assets/images/Logo.svg'
import { getVersion } from '@tauri-apps/api/app'
import pkg from '../../package.json'

const logo = logoImage
// Version réelle de l'application (Tauri), sinon celle du build : jamais écrite en dur
const appVersion = ref(pkg.version)
getVersion().then(v => { appVersion.value = v }).catch(() => {})
const userStore = useUserStore()
const gameStore = useGameStore()
const themeStore = useThemeStore()
const updaterStore = useUpdaterStore()
const { t, locale } = useI18n()


const tabs = ['Account', 'Profile', 'Application', 'Storage', 'Integrations', 'Security', 'Notifications', 'Appearance', 'Updates']
const route = useRoute()
/** Tab requested by a deep link such as /settings?tab=Integrations, if it exists. */
const requestedTab = (): string | null => {
  const tab = route.query.tab
  return typeof tab === 'string' && tabs.includes(tab) ? tab : null
}
const activeTab = ref(requestedTab() ?? 'Account')
watch(() => route.query.tab, () => {
  const tab = requestedTab()
  if (tab) activeTab.value = tab
})
const tabIcons: Record<string, string> = {
  Account: 'fas fa-user-cog',
  Profile: 'fas fa-id-card',
  Application: 'fas fa-desktop',
  Storage: 'fas fa-hdd',
  Integrations: 'fas fa-plug',
  Security: 'fas fa-shield-alt',
  Notifications: 'fas fa-bell',
  Appearance: 'fas fa-palette',
  Updates: 'fas fa-sync-alt'
}

const form = reactive({
  username: '',
  email: '',
  currentPassword: '',
  language: 'English',
  bio: '',
  social_links: {
    twitter: '',
    discord: '',
    website: ''
  },
  notification_preferences: {
    email_updates: true,
    push_notifications: true,
    marketing_emails: false
  }
})

const passwordForm = reactive({
  currentPassword: '',
  newPassword: '',
  confirmPassword: ''
})

const statusMessage = ref('')
const statusType = ref('')
const minimizeToTray = ref(localStorage.getItem('vextMinimizeToTray') === 'true')
const autoStart = ref(localStorage.getItem('vextAutoStart') === 'true')
const toggleMinimizeToTray = () => {
  localStorage.setItem('vextMinimizeToTray', String(minimizeToTray.value))
  void tauriAPI.setMinimizeToTray(minimizeToTray.value)
}
const toggleAutoStart = () => {
  localStorage.setItem('vextAutoStart', String(autoStart.value))
  void tauriAPI.setAutostart(autoStart.value)
}
const pathSelector = ref<InstanceType<typeof InstallPathSelector> | null>(null)
// Disques de bibliothèque (plusieurs, un par défaut) — partagés avec les installations Steam via Vext
const libraries = ref<string[]>(getLibraries())
const defaultLibrary = ref(getDefaultLibrary())
const drives = ref<DriveInfo[]>([])
const refreshLibraries = () => {
    libraries.value = getLibraries()
    defaultLibrary.value = getDefaultLibrary()
}
const normDrive = (p: string) => p.trim().replace(/[\\/]+$/, '').toUpperCase()
const isDefaultLibrary = (p: string) => normDrive(p) === normDrive(defaultLibrary.value)
const libraryFreeSpace = (p: string) => {
    const d = drives.value.find(x => normDrive(x.path) === normDrive(p))
    if (!d || !d.total_bytes) return ''
    return `${(d.free_bytes / 1073741824).toFixed(1)} Go libres sur ${(d.total_bytes / 1073741824).toFixed(0)} Go`
}
tauriAPI.listDrives().then(d => { drives.value = d }).catch(() => {})

const changeInstallDrive = async () => {
    const picked = await pathSelector.value?.show()
    if (!picked) return
    addLibrary(picked)
    refreshLibraries()
    statusMessage.value = `Disque ajouté : ${picked}`
    statusType.value = 'success'
    setTimeout(() => { statusMessage.value = '' }, 3000)
}
const makeDefaultLibrary = (p: string) => { setDefaultLibrary(p); refreshLibraries() }
const dropLibrary = (p: string) => { removeLibrary(p); refreshLibraries() }

onMounted(async () => {
  if ((window as any).__TAURI_INTERNALS__) {
    void tauriAPI.setMinimizeToTray(minimizeToTray.value)
    void tauriAPI.setAutostart(autoStart.value)
  }
  if (!userStore.user) {
    await userStore.fetchProfile()
  }
  if (userStore.user) {
    form.username = userStore.user.username || ''
    form.email = userStore.user.email || ''
    form.language = userStore.user.language || 'English'
    if (['English', 'French', 'Spanish'].includes(form.language)) {
      locale.value = form.language
    }
    form.bio = userStore.user.bio || ''
    if (userStore.user.social_links) {
      form.social_links = { ...userStore.user.social_links }
    }
    if (userStore.user.notification_preferences) {
      form.notification_preferences = { ...userStore.user.notification_preferences }
    }
  }
})

watch(activeTab, () => {
  statusMessage.value = ''
  statusType.value = ''
})

watch(() => form.language, (lang) => {
  if (['English', 'French', 'Spanish'].includes(lang)) {
    locale.value = lang
  }
})

onUnmounted(() => {
  clearSteamPollTimer()
})

const saveChanges = async () => {
  statusMessage.value = ''
  
  if (!userStore.user) return

  const payload: any = {}
  let hasChanges = false

  // Check primitive fields
  if (form.username !== userStore.user.username) {
      payload.username = form.username
      hasChanges = true
  }
  if (form.email !== userStore.user.email) {
      payload.email = form.email
      payload.currentPassword = form.currentPassword
      hasChanges = true
  }
  if (form.language !== userStore.user.language) {
      payload.language = form.language
      hasChanges = true
  }
  if (form.bio !== userStore.user.bio) {
      payload.bio = form.bio
      hasChanges = true
  }

  // Check objects
  if (JSON.stringify(form.social_links) !== JSON.stringify(userStore.user.social_links)) {
      payload.social_links = form.social_links
      hasChanges = true
  }
  if (JSON.stringify(form.notification_preferences) !== JSON.stringify(userStore.user.notification_preferences)) {
      payload.notification_preferences = form.notification_preferences
      hasChanges = true
  }

  if (!hasChanges) {
      statusMessage.value = 'No changes to save.'
      statusType.value = 'info'
      setTimeout(() => { statusMessage.value = '' }, 3000)
      return
  }

  try {
    await userStore.updateProfile(payload)
    
    // Apply language change only on save
    if (payload.language) {
        locale.value = payload.language
    }
    
    form.currentPassword = ''
    statusMessage.value = 'Settings saved successfully!'
    statusType.value = 'success'
    
    setTimeout(() => {
      statusMessage.value = ''
    }, 3000)
  } catch (error: any) {
    statusMessage.value = error.response?.data?.message || 'Failed to save settings.'
    statusType.value = 'error'
  }
}

const PASSWORD_MIN_LENGTH = 8
const changingPassword = ref(false)

const showPasswordStatus = (key: string, type: 'success' | 'error') => {
    statusMessage.value = t(`settings.security.${key}`)
    statusType.value = type
    setTimeout(() => { statusMessage.value = '' }, 4000)
}

const changePassword = async () => {
    if (changingPassword.value) return
    const { currentPassword, newPassword, confirmPassword } = passwordForm
    if (!currentPassword || !newPassword || !confirmPassword) return showPasswordStatus('missing_fields', 'error')
    if (newPassword.length < PASSWORD_MIN_LENGTH) return showPasswordStatus('too_short', 'error')
    if (newPassword !== confirmPassword) return showPasswordStatus('mismatch', 'error')
    if (newPassword === currentPassword) return showPasswordStatus('same_as_current', 'error')

    changingPassword.value = true
    try {
        await axios.post('/auth/change-password', { currentPassword, newPassword })
        passwordForm.currentPassword = ''
        passwordForm.newPassword = ''
        passwordForm.confirmPassword = ''
        showPasswordStatus('success', 'success')
    } catch (error: any) {
        const status = error.response?.status
        const code = error.response?.data?.code
        if (status === 429) showPasswordStatus('too_many_attempts', 'error')
        else if (code === 'wrong_current_password') showPasswordStatus('wrong_current', 'error')
        else if (code === 'too_short') showPasswordStatus('too_short', 'error')
        else if (code === 'same_as_current') showPasswordStatus('same_as_current', 'error')
        else showPasswordStatus('failed', 'error')
    } finally {
        changingPassword.value = false
    }
}

// === Theme & Plugins Logic ===
const availableThemes = [
    { id: 'default', name: 'VEXT Default', previewColor: '#ff7eb3' },
    { id: 'cyberpunk', name: 'Cyberpunk', previewColor: '#00f3ff', requiredItem: 'Theme: Cyberpunk' },
    { id: 'retro', name: 'Synthwave Retro', previewColor: '#ff2a6d', requiredItem: 'Theme: Retro' },
    { id: 'minimal', name: 'Minimalist', previewColor: '#ffffff' }
]

const selectTheme = (themeId: string) => {
    /* 
       // Logic for Item Check (commented out for functionality demo, can be enabled if items exist)
       const theme = availableThemes.find(t => t.id === themeId);
       if (theme?.requiredItem) {
           const hasItem = itemStore.myItems.find(i => i.name === theme.requiredItem);
           if (!hasItem) {
               statusMessage.value = `You need to own '${theme.requiredItem}' to use this theme!`;
               statusType.value = 'error';
               return;
           }
       }
    */
    themeStore.setTheme(themeId);
}

const addNewPlugin = () => {
    // Mock user adding a plugin
    const name = prompt("Enter Plugin Name (e.g. 'Damage Meter')");
    if (name) {
        themeStore.addPlugin({
            name,
            version: '1.0.0',
            enabled: true
        });
    }
}

const isLinkingSteam = ref(false)
let steamPollTimer: ReturnType<typeof setInterval> | null = null
const clearSteamPollTimer = () => {
    if (steamPollTimer) {
        clearInterval(steamPollTimer)
        steamPollTimer = null
    }
}
const linkSteamAccount = async () => {
    isLinkingSteam.value = true
    statusMessage.value = ''
    clearSteamPollTimer()
    try {
        const res = await axios.post('/steam/link/start')
        if (res.data?.authUrl) {
            await tauriAPI.openExternalUrl(res.data.authUrl)
            statusMessage.value = 'Page Steam ouverte dans votre navigateur. Connectez-vous pour finaliser la liaison.'
            statusType.value = 'info'
            const started = Date.now()
            steamPollTimer = setInterval(async () => {
                if (Date.now() - started > 120000) {
                    clearSteamPollTimer()
                    isLinkingSteam.value = false
                    return
                }
                try {
                    await userStore.fetchProfile()
                    if (userStore.user?.steam_id) {
                        clearSteamPollTimer()
                        isLinkingSteam.value = false
                        statusMessage.value = `Compte Steam ${userStore.user.steam_username || userStore.user.steam_id} lié avec succès !`
                        statusType.value = 'success'
                    }
                } catch {
                    /* ignore */
                }
            }, 3000)
        }
    } catch (error: any) {
        clearSteamPollTimer()
        isLinkingSteam.value = false
        statusMessage.value = error.response?.data?.message || 'Impossible de démarrer la connexion Steam.'
        statusType.value = 'error'
    }
}

const unlinkSteamAccount = async () => {
    try {
        await axios.delete('/steam/link')
        await userStore.fetchProfile()
        statusMessage.value = 'Compte Steam délié.'
        statusType.value = 'info'
    } catch (error: any) {
        statusMessage.value = error.response?.data?.message || 'Impossible de délier le compte Steam.'
        statusType.value = 'error'
    }
}

const isLinkingEpic = ref(false)
const linkEpicAccount = async () => {
    isLinkingEpic.value = true
    try {
        const res = await axios.post('/platforms/epic/link/start')
        if (res.data?.mode === 'oauth' && res.data?.url) {
            await tauriAPI.openExternalUrl(res.data.url)
            statusMessage.value = 'Page Epic Games ouverte dans votre navigateur.'
        } else {
            await axios.post('/platforms/epic/link', { epic_id: 'local', epic_username: 'Epic Games (Local)' })
            await userStore.fetchProfile()
            await gameStore.scanEpicGames()
            statusMessage.value = 'Compte Epic Games connecté (scan local actif).'
        }
        statusType.value = 'success'
    } catch (error: any) {
        statusMessage.value = error.response?.data?.message || 'Impossible de connecter Epic Games.'
        statusType.value = 'error'
    } finally {
        isLinkingEpic.value = false
    }
}

const unlinkEpicAccount = async () => {
    try {
        await axios.delete('/platforms/epic/link')
        await userStore.fetchProfile()
        statusMessage.value = 'Compte Epic Games délié.'
        statusType.value = 'info'
    } catch (error: any) {
        statusMessage.value = error.response?.data?.message || 'Impossible de délier Epic Games.'
        statusType.value = 'error'
    }
}

const isLinkingEa = ref(false)
const linkEaAccount = async () => {
    isLinkingEa.value = true
    try {
        await axios.post('/platforms/ea/link', { ea_id: 'local', ea_username: 'EA App (Local)' })
        await userStore.fetchProfile()
        await gameStore.scanEaGames()
        statusMessage.value = 'Compte EA App connecté (scan local actif).'
        statusType.value = 'success'
    } catch (error: any) {
        statusMessage.value = error.response?.data?.message || 'Impossible de connecter EA App.'
        statusType.value = 'error'
    } finally {
        isLinkingEa.value = false
    }
}

const unlinkEaAccount = async () => {
    try {
        await axios.delete('/platforms/ea/link')
        await userStore.fetchProfile()
        statusMessage.value = 'Compte EA App délié.'
        statusType.value = 'info'
    } catch (error: any) {
        statusMessage.value = error.response?.data?.message || 'Impossible de délier EA App.'
        statusType.value = 'error'
    }
}
</script>

<template>
  <div class="settings-page">
    <div class="settings-container">
      <!-- Sidebar Navigation -->
      <aside class="settings-sidebar">
        <div class="sidebar-header">
          <img :src="logo" alt="VEXT Logo" class="sidebar-logo" />
          <span class="sidebar-title">Settings</span>
        </div>
        <nav class="sidebar-nav" aria-label="Settings sections">
          <button
            v-for="tab in tabs"
            :key="tab"
            type="button"
            class="nav-item"
            :class="{ active: activeTab === tab }"
            @click="activeTab = tab"
          >
            <i :class="tabIcons[tab]" class="nav-icon"></i>
            <span class="nav-label">{{ t(`settings.tabs.${tab}`) }}</span>
          </button>
        </nav>
      </aside>

      <!-- Main Content -->
      <main class="settings-content">
        <header class="content-header">
          <h1 class="page-title">{{ t('settings.title', { tab: t(`settings.tabs.${activeTab}`) }) }}</h1>
        </header>

        <!-- ACCOUNT TAB -->
        <div v-if="activeTab === 'Account'" class="tab-content">
          <!-- General Account Info Card -->
          <section class="settings-card">
            <div class="card-header">
              <h2 class="card-title">Informations du compte</h2>
              <p class="card-desc">Gérez votre identifiant, adresse e-mail et langue de l'interface.</p>
            </div>
            <div class="card-body">
              <div class="form-group">
                <label>{{ t('settings.account.username') }}</label>
                <input v-model="form.username" type="text" class="form-input" />
              </div>
              <div class="form-group">
                <label>{{ t('settings.account.email') }}</label>
                <input v-model="form.email" type="email" class="form-input" />
              </div>
              <div v-if="userStore.user && form.email !== userStore.user.email" class="form-group">
                <label>{{ t('settings.account.current_password') }}</label>
                <input v-model="form.currentPassword" type="password" class="form-input" autocomplete="current-password" />
              </div>
              <div class="form-group">
                <label>{{ t('settings.account.language') }}</label>
                <div class="select-wrapper">
                  <select v-model="form.language" class="form-input form-select">
                    <option value="English">English</option>
                    <option value="French">Français</option>
                    <option value="Spanish">Español</option>
                  </select>
                  <i class="fas fa-chevron-down select-icon"></i>
                </div>
              </div>
            </div>
          </section>
        </div>

        <!-- INTEGRATIONS TAB -->
        <div v-if="activeTab === 'Integrations'" class="tab-content">
          <!-- Connected Platforms Card -->
          <section class="settings-card">
            <div class="card-header">
              <h2 class="card-title">Plateformes connectées</h2>
              <p class="card-desc">Synchronisez vos bibliothèques de jeux externes avec VEXT.</p>
            </div>
            <div class="card-body">
              <div class="setting-row">
                <div class="setting-info">
                  <div class="setting-label">
                    <i class="fab fa-steam platform-icon steam"></i>
                    <span>{{ userStore.user?.steam_id ? (userStore.user?.steam_username || 'Compte Steam lié') : 'Compte Steam (OpenID 2.0 + Scan local)' }}</span>
                  </div>
                  <p class="setting-desc">
                    {{ userStore.user?.steam_id ? `SteamID64 : ${userStore.user.steam_id} (synchronisé avec le scan local)` : 'Liez votre compte Steam pour synchroniser toute votre bibliothèque (en plus du scan local).' }}
                  </p>
                </div>
                <div class="setting-control">
                  <button v-if="userStore.user?.steam_id" type="button" class="btn-danger" @click="unlinkSteamAccount">
                    Délier
                  </button>
                  <button v-else type="button" class="btn-secondary" @click="linkSteamAccount" :disabled="isLinkingSteam">
                    <i class="fab fa-steam"></i>
                    <span>{{ isLinkingSteam ? 'Connexion...' : 'Se connecter avec Steam' }}</span>
                  </button>
                </div>
              </div>

              <div class="setting-row">
                <div class="setting-info">
                  <div class="setting-label">
                    <i class="fas fa-bolt platform-icon epic"></i>
                    <span>{{ userStore.user?.epic_id ? (userStore.user?.epic_username || 'Compte Epic Games lié') : 'Compte Epic Games (OAuth + Scan local)' }}</span>
                  </div>
                  <p class="setting-desc">
                    {{ userStore.user?.epic_id ? 'Synchronisé avec votre bibliothèque Epic Games Launcher.' : 'Connectez Epic Games pour synchroniser vos jeux installés.' }}
                  </p>
                </div>
                <div class="setting-control">
                  <button v-if="userStore.user?.epic_id" type="button" class="btn-danger" @click="unlinkEpicAccount">
                    Délier
                  </button>
                  <button v-else type="button" class="btn-secondary" @click="linkEpicAccount" :disabled="isLinkingEpic">
                    <i class="fas fa-bolt"></i>
                    <span>{{ isLinkingEpic ? 'Connexion...' : 'Se connecter avec Epic Games' }}</span>
                  </button>
                </div>
              </div>

              <div class="setting-row">
                <div class="setting-info">
                  <div class="setting-label">
                    <i class="fas fa-gamepad platform-icon ea"></i>
                    <span>{{ userStore.user?.ea_id ? (userStore.user?.ea_username || 'Compte EA App lié') : 'Compte EA App (Scan local)' }}</span>
                  </div>
                  <p class="setting-desc">
                    {{ userStore.user?.ea_id ? 'Synchronisé avec vos jeux EA App / Origin locaux.' : 'Connectez EA App pour détecter automatiquement vos jeux EA.' }}
                  </p>
                </div>
                <div class="setting-control">
                  <button v-if="userStore.user?.ea_id" type="button" class="btn-danger" @click="unlinkEaAccount">
                    Délier
                  </button>
                  <button v-else type="button" class="btn-secondary" @click="linkEaAccount" :disabled="isLinkingEa">
                    <i class="fas fa-gamepad"></i>
                    <span>{{ isLinkingEa ? 'Connexion...' : 'Connecter EA App' }}</span>
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>

        <!-- STORAGE TAB -->
        <div v-if="activeTab === 'Storage'" class="tab-content">
          <!-- Libraries / Install Drives Card -->
          <section class="settings-card">
            <div class="card-header card-header-row">
              <div>
                <h2 class="card-title">Bibliothèques (disques d'installation)</h2>
                <p class="card-desc">
                  Ajoutez plusieurs disques et choisissez-en un à chaque installation. Les jeux VEXT vont dans VextLibrary\vextapps\common, et les jeux Steam installés via Vext dans la bibliothèque Steam du même disque.
                </p>
              </div>
              <button type="button" class="btn-secondary shrink-0" @click="changeInstallDrive">
                <i class="fas fa-plus"></i>
                <span>Ajouter un disque</span>
              </button>
            </div>
            <div class="card-body">
              <div v-if="libraries.length === 0" class="setting-row">
                <div class="setting-info">
                  <div class="setting-label">Aucun disque configuré</div>
                  <p class="setting-desc">Un disque vous sera demandé lors de votre première installation.</p>
                </div>
              </div>
              <div v-for="lib in libraries" :key="lib" class="setting-row">
                <div class="setting-info">
                  <div class="setting-label">
                    <i class="fas fa-hdd platform-icon drive"></i>
                    <span>{{ lib }}</span>
                    <span v-if="isDefaultLibrary(lib)" class="badge-default">
                      <i class="fas fa-star"></i> Par défaut
                    </span>
                  </div>
                  <p v-if="libraryFreeSpace(lib)" class="setting-desc">{{ libraryFreeSpace(lib) }}</p>
                </div>
                <div class="setting-control setting-actions">
                  <button v-if="!isDefaultLibrary(lib)" type="button" class="btn-secondary btn-sm" @click="makeDefaultLibrary(lib)">
                    Par défaut
                  </button>
                  <button v-if="libraries.length > 1" type="button" class="btn-danger btn-sm" @click="dropLibrary(lib)">
                    Retirer
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>

        <!-- APPLICATION TAB -->
        <div v-if="activeTab === 'Application'" class="tab-content">
          <!-- Desktop App Behavior Card -->
          <section class="settings-card">
            <div class="card-header">
              <h2 class="card-title">Application (Bureau)</h2>
              <p class="card-desc">Comportement de l'application VEXT sur votre système.</p>
            </div>
            <div class="card-body">
              <div class="setting-row">
                <div class="setting-info">
                  <div class="setting-label">Réduire dans la barre des tâches à la fermeture</div>
                  <p class="setting-desc">Garde VEXT actif en arrière-plan lorsque vous fermez la fenêtre.</p>
                </div>
                <div class="setting-control">
                  <label class="switch">
                    <input type="checkbox" v-model="minimizeToTray" @change="toggleMinimizeToTray">
                    <span class="slider round"></span>
                  </label>
                </div>
              </div>
              <div class="setting-row">
                <div class="setting-info">
                  <div class="setting-label">Lancer VEXT au démarrage de Windows</div>
                  <p class="setting-desc">Démarre automatiquement VEXT à l'ouverture de votre session Windows.</p>
                </div>
                <div class="setting-control">
                  <label class="switch">
                    <input type="checkbox" v-model="autoStart" @change="toggleAutoStart">
                    <span class="slider round"></span>
                  </label>
                </div>
              </div>
            </div>
          </section>
        </div>

        <!-- PROFILE TAB -->
        <div v-if="activeTab === 'Profile'" class="tab-content">
          <section class="settings-card">
            <div class="card-header">
              <h2 class="card-title">{{ t('settings.tabs.Profile') }}</h2>
              <p class="card-desc">Personnalisez votre biographie et vos liens publics.</p>
            </div>
            <div class="card-body">
              <div class="form-group">
                <label>{{ t('settings.account.bio') }}</label>
                <textarea v-model="form.bio" rows="4" class="form-input form-textarea" placeholder="Tell us about yourself..."></textarea>
              </div>
            </div>
          </section>

          <section class="settings-card">
            <div class="card-header">
              <h2 class="card-title">{{ t('settings.account.social_links') }}</h2>
              <p class="card-desc">Ajoutez vos profils sociaux pour que vos amis puissent vous retrouver.</p>
            </div>
            <div class="card-body">
              <div class="form-group">
                <label>{{ t('settings.account.twitter') }}</label>
                <input v-model="form.social_links.twitter" type="text" class="form-input" placeholder="@username" />
              </div>
              <div class="form-group">
                <label>{{ t('settings.account.discord') }}</label>
                <input v-model="form.social_links.discord" type="text" class="form-input" placeholder="username#0000" />
              </div>
              <div class="form-group">
                <label>{{ t('settings.account.website') }}</label>
                <input v-model="form.social_links.website" type="text" class="form-input" placeholder="https://example.com" />
              </div>
            </div>
          </section>
        </div>

        <!-- SECURITY TAB -->
        <div v-if="activeTab === 'Security'" class="tab-content">
          <section class="settings-card">
            <div class="card-header">
              <h2 class="card-title">{{ t('settings.tabs.Security') }}</h2>
              <p class="card-desc">{{ t('settings.security.description') }}</p>
            </div>
            <div class="card-body">
              <div class="form-group">
                <label>{{ t('settings.security.current_password') }}</label>
                <input v-model="passwordForm.currentPassword" type="password" class="form-input" autocomplete="current-password" />
              </div>
              <div class="form-group">
                <label>{{ t('settings.security.new_password') }}</label>
                <input v-model="passwordForm.newPassword" type="password" class="form-input" autocomplete="new-password" />
              </div>
              <div class="form-group">
                <label>{{ t('settings.security.confirm_password') }}</label>
                <input v-model="passwordForm.confirmPassword" type="password" class="form-input" autocomplete="new-password" />
              </div>
              <div class="card-actions">
                <button type="button" class="btn-primary" :disabled="changingPassword" @click="changePassword">
                  {{ t('settings.security.update_btn') }}
                </button>
              </div>
            </div>
          </section>
        </div>

        <!-- NOTIFICATIONS TAB -->
        <div v-if="activeTab === 'Notifications'" class="tab-content">
          <section class="settings-card">
            <div class="card-header">
              <h2 class="card-title">{{ t('settings.notifications.section_title') }}</h2>
              <p class="card-desc">Choisissez comment et quand VEXT vous informe.</p>
            </div>
            <div class="card-body">
              <div class="setting-row">
                <div class="setting-info">
                  <div class="setting-label">{{ t('settings.notifications.email_updates') }}</div>
                  <p class="setting-desc">{{ t('settings.notifications.email_updates_desc') }}</p>
                </div>
                <div class="setting-control">
                  <label class="switch">
                    <input type="checkbox" v-model="form.notification_preferences.email_updates">
                    <span class="slider round"></span>
                  </label>
                </div>
              </div>

              <div class="setting-row">
                <div class="setting-info">
                  <div class="setting-label">{{ t('settings.notifications.push_notifications') }}</div>
                  <p class="setting-desc">{{ t('settings.notifications.push_notifications_desc') }}</p>
                </div>
                <div class="setting-control">
                  <label class="switch">
                    <input type="checkbox" v-model="form.notification_preferences.push_notifications">
                    <span class="slider round"></span>
                  </label>
                </div>
              </div>

              <div class="setting-row">
                <div class="setting-info">
                  <div class="setting-label">{{ t('settings.notifications.marketing_emails') }}</div>
                  <p class="setting-desc">{{ t('settings.notifications.marketing_emails_desc') }}</p>
                </div>
                <div class="setting-control">
                  <label class="switch">
                    <input type="checkbox" v-model="form.notification_preferences.marketing_emails">
                    <span class="slider round"></span>
                  </label>
                </div>
              </div>
            </div>
          </section>
        </div>

        <!-- APPEARANCE TAB -->
        <div v-if="activeTab === 'Appearance'" class="tab-content">
          <section class="settings-card">
            <div class="card-header">
              <h2 class="card-title">{{ t('settings.appearance.display_mode') }}</h2>
              <p class="card-desc">Basculez entre le thème sombre et le thème clair.</p>
            </div>
            <div class="card-body">
              <div class="setting-row">
                <div class="setting-info">
                  <div class="setting-label">{{ t('settings.appearance.dark_mode') }}</div>
                  <p class="setting-desc">{{ t('settings.appearance.dark_mode_desc') }}</p>
                </div>
                <div class="setting-control">
                  <label class="switch">
                    <input type="checkbox" :checked="themeStore.darkMode" @change="themeStore.toggleDarkMode()">
                    <span class="slider round"></span>
                  </label>
                </div>
              </div>
            </div>
          </section>

          <section class="settings-card">
            <div class="card-header">
              <h2 class="card-title">{{ t('settings.appearance.themes') }}</h2>
              <p class="card-desc">Sélectionnez la palette visuelle de votre client VEXT.</p>
            </div>
            <div class="card-body">
              <div class="themes-grid">
                <button
                  v-for="theme in availableThemes"
                  :key="theme.id"
                  type="button"
                  class="theme-card"
                  :class="{ active: themeStore.currentTheme === theme.id }"
                  @click="selectTheme(theme.id)"
                >
                  <div class="theme-preview" :style="{ background: theme.previewColor }"></div>
                  <div class="theme-info">
                    <div class="theme-name">{{ theme.name }}</div>
                    <div v-if="theme.requiredItem" class="theme-req">
                      <i class="fas fa-lock"></i> {{ theme.requiredItem }}
                    </div>
                  </div>
                  <i v-if="themeStore.currentTheme === theme.id" class="fas fa-check theme-check"></i>
                </button>
              </div>
            </div>
          </section>

          <section class="settings-card">
            <div class="card-header card-header-row">
              <div>
                <h2 class="card-title">{{ t('settings.appearance.community_plugins') }}</h2>
                <p class="card-desc">Gérez les extensions installées dans votre client.</p>
              </div>
              <button type="button" class="btn-secondary shrink-0" @click="addNewPlugin()">
                <i class="fas fa-plus"></i>
                <span>{{ t('settings.appearance.install_plugin') }}</span>
              </button>
            </div>
            <div class="card-body">
              <div v-if="themeStore.plugins.length === 0" class="empty-state">
                {{ t('settings.appearance.no_plugins') }}
              </div>
              <div v-for="(plugin, index) in themeStore.plugins" :key="index" class="setting-row">
                <div class="setting-info">
                  <div class="setting-label">{{ plugin.name }}</div>
                  <p class="setting-desc">v{{ plugin.version }}</p>
                </div>
                <div class="setting-control">
                  <button type="button" class="btn-danger btn-sm" @click="themeStore.removePlugin(Number(index))">
                    {{ t('settings.appearance.remove') }}
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>

        <!-- UPDATES TAB -->
        <div v-if="activeTab === 'Updates'" class="tab-content">
          <section class="settings-card">
            <div class="card-header">
              <div class="app-brand-info">
                <img :src="logo" alt="VEXT" class="app-logo-small" />
                <div>
                  <h2 class="card-title">{{ t('settings.updates.client_name') }}</h2>
                  <p class="card-desc">Version v{{ appVersion }} &bull; {{ t('settings.updates.channel') }}</p>
                </div>
              </div>
            </div>
            <div class="card-body">
              <div class="update-status-row">
                <div class="status-indicator">
                  <template v-if="updaterStore.status === 'checking'">
                    <i class="fas fa-spinner fa-spin icon-spin"></i>
                    <span>{{ t('settings.updates.checking') }}</span>
                  </template>
                  <template v-else-if="updaterStore.status === 'available'">
                    <i class="fas fa-arrow-alt-circle-up icon-available"></i>
                    <span>{{ t('settings.updates.available', { version: 'v' + (updaterStore.updateInfo?.version || '') }) }}</span>
                  </template>
                  <template v-else-if="updaterStore.status === 'downloading'">
                    <i class="fas fa-cloud-download-alt icon-downloading"></i>
                    <span>{{ t('settings.updates.downloading', { progress: updaterStore.progress }) }}</span>
                  </template>
                  <template v-else-if="updaterStore.status === 'error'">
                    <i class="fas fa-exclamation-circle icon-error"></i>
                    <span>{{ updaterStore.errorMessage || t('settings.updates.error_default') }}</span>
                  </template>
                  <template v-else>
                    <i class="fas fa-check-circle icon-success"></i>
                    <span>{{ t('settings.updates.up_to_date') }}</span>
                  </template>
                </div>
              </div>

              <div v-if="updaterStore.status === 'downloading'" class="updates-progress-bar">
                <div class="progress-fill" :style="{ width: updaterStore.progress + '%' }"></div>
              </div>

              <div v-if="updaterStore.updateInfo?.body" class="release-preview">
                <h4>{{ t('settings.updates.release_notes') }}</h4>
                <div class="notes-body">{{ updaterStore.updateInfo.body }}</div>
              </div>

              <div class="updates-actions">
                <button
                  type="button"
                  class="btn-secondary"
                  :disabled="updaterStore.status === 'checking' || updaterStore.status === 'downloading'"
                  @click="updaterStore.checkForUpdates(false)"
                >
                  <i class="fas fa-sync-alt" :class="{ 'fa-spin': updaterStore.status === 'checking' }"></i>
                  <span>{{ t('settings.updates.check_btn') }}</span>
                </button>

                <button
                  v-if="updaterStore.status === 'available'"
                  type="button"
                  class="btn-primary"
                  @click="updaterStore.startUpdate()"
                >
                  <i class="fas fa-download"></i>
                  <span>{{ t('settings.updates.install_btn', { version: updaterStore.updateInfo?.version }) }}</span>
                </button>
              </div>
            </div>
          </section>
        </div>

        <!-- Footer Save & Status -->
        <div v-if="(activeTab !== 'Security' && activeTab !== 'Updates') || statusMessage" class="settings-footer">
          <button
            v-if="activeTab !== 'Security' && activeTab !== 'Updates'"
            type="button"
            class="btn-primary"
            @click="saveChanges"
            :disabled="userStore.isLoading"
          >
            {{ userStore.isLoading ? t('settings.saving') : t('settings.save_btn') }}
          </button>

          <div v-if="statusMessage" class="status-message" :class="statusType">
            {{ statusMessage }}
          </div>
        </div>
      </main>
    </div>
    <InstallPathSelector ref="pathSelector" />
  </div>
</template>

<style scoped>
.settings-page {
  display: flex;
  justify-content: center;
  align-items: flex-start;
  min-height: 100%;
  padding: 32px 24px 64px;
  font-family: 'Inter', system-ui, -apple-system, sans-serif;
  color: var(--text-primary);
  box-sizing: border-box;
}

.settings-container {
  display: flex;
  align-items: flex-start;
  width: 100%;
  max-width: 980px;
  gap: 28px;
}

/* Sidebar Navigation */
.settings-sidebar {
  width: 232px;
  flex-shrink: 0;
  position: sticky;
  top: 24px;
  background: var(--glass-bg);
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  padding: 16px 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sidebar-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 10px 12px;
  border-bottom: 1px solid var(--glass-border);
}

.sidebar-logo {
  width: 28px;
  height: 28px;
  object-fit: contain;
}

.sidebar-title {
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--text-primary);
  letter-spacing: -0.01em;
}

.sidebar-nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  padding: 10px 12px;
  border: none;
  border-radius: 9px;
  background: transparent;
  color: var(--text-secondary);
  font-family: inherit;
  font-size: 0.9rem;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  position: relative;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.nav-item:hover {
  background: rgba(255, 255, 255, 0.05);
  color: var(--text-primary);
}

.nav-item.active {
  background: rgba(255, 126, 179, 0.12);
  color: var(--text-primary);
  font-weight: 600;
}

.nav-item.active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 8px;
  bottom: 8px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: #ff7eb3;
}

.nav-icon {
  width: 16px;
  text-align: center;
  font-size: 0.9rem;
  opacity: 0.85;
}

.nav-item.active .nav-icon {
  color: #ff7eb3;
  opacity: 1;
}

/* Main Content */
.settings-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.content-header {
  padding-bottom: 4px;
}

.page-title {
  margin: 0;
  font-size: 1.5rem;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--text-primary);
}

.tab-content {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

/* Setting Cards */
.settings-card {
  background: var(--glass-bg);
  border: 1px solid var(--glass-border);
  border-radius: 14px;
  overflow: hidden;
}

.card-header {
  padding: 18px 22px 14px;
  border-bottom: 1px solid var(--glass-border);
}

.card-header-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.card-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  color: var(--text-primary);
}

.card-desc {
  margin: 4px 0 0;
  font-size: 0.84rem;
  color: var(--text-secondary);
  line-height: 1.45;
}

.card-body {
  padding: 18px 22px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* Setting Rows (Title + Description on left, Control on right) */
.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--glass-border);
}

.setting-row:last-child {
  padding-bottom: 0;
  border-bottom: none;
}

.setting-info {
  flex: 1;
  min-width: 0;
}

.setting-label {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 0.92rem;
  font-weight: 600;
  color: var(--text-primary);
}

.setting-desc {
  margin: 4px 0 0;
  font-size: 0.82rem;
  color: var(--text-secondary);
  line-height: 1.4;
}

.setting-control {
  flex-shrink: 0;
  display: flex;
  align-items: center;
}

.setting-actions {
  gap: 8px;
}

.platform-icon {
  font-size: 1rem;
}
.platform-icon.steam { color: #66c0f4; }
.platform-icon.epic { color: #a78bfa; }
.platform-icon.ea { color: #ff4747; }
.platform-icon.drive { color: #4a9eff; }

.badge-default {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(245, 197, 24, 0.14);
  color: #f5c518;
  font-size: 0.75rem;
  font-weight: 600;
}

/* Form Controls */
.form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.form-group label {
  font-size: 0.84rem;
  font-weight: 500;
  color: var(--text-secondary);
}

.form-input {
  width: 100%;
  box-sizing: border-box;
  background: rgba(0, 0, 0, 0.2);
  border: 1px solid var(--glass-border);
  border-radius: 9px;
  padding: 10px 14px;
  color: var(--text-primary);
  font-family: inherit;
  font-size: 0.92rem;
  outline: none;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.form-input:focus {
  border-color: #ff7eb3;
  background: rgba(0, 0, 0, 0.3);
}

.form-textarea {
  resize: vertical;
  min-height: 92px;
}

.select-wrapper {
  position: relative;
}

.form-select {
  appearance: none;
  padding-right: 36px;
  cursor: pointer;
}

.form-select option {
  background-color: var(--bg-secondary);
  color: var(--text-primary);
}

.select-icon {
  position: absolute;
  right: 14px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--text-secondary);
  font-size: 0.8rem;
  pointer-events: none;
}

.card-actions {
  display: flex;
  justify-content: flex-end;
  padding-top: 4px;
}

/* Buttons */
.btn-primary,
.btn-secondary,
.btn-danger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border-radius: 9px;
  font-family: inherit;
  font-size: 0.88rem;
  font-weight: 600;
  padding: 9px 16px;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, opacity 0.15s ease;
}

.btn-sm {
  padding: 6px 12px;
  font-size: 0.82rem;
}

.shrink-0 {
  flex-shrink: 0;
}

.btn-primary {
  background: #ff7eb3;
  border: 1px solid #ff7eb3;
  color: #14121b;
}

.btn-primary:hover:not(:disabled) {
  background: #ff66a6;
  border-color: #ff66a6;
}

.btn-primary:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.btn-secondary {
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid var(--glass-border);
  color: var(--text-primary);
}

.btn-secondary:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.12);
}

.btn-secondary:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.btn-danger {
  background: rgba(231, 76, 60, 0.14);
  border: 1px solid rgba(231, 76, 60, 0.3);
  color: #f87171;
}

.btn-danger:hover {
  background: rgba(231, 76, 60, 0.24);
}

/* Toggle Switch */
.switch {
  position: relative;
  display: inline-block;
  width: 44px;
  height: 24px;
  flex-shrink: 0;
}

.switch input {
  opacity: 0;
  width: 0;
  height: 0;
}

.slider {
  position: absolute;
  cursor: pointer;
  inset: 0;
  background-color: rgba(255, 255, 255, 0.14);
  transition: background-color 0.2s ease;
}

.slider::before {
  position: absolute;
  content: '';
  height: 18px;
  width: 18px;
  left: 3px;
  bottom: 3px;
  background-color: #ffffff;
  transition: transform 0.2s ease;
}

input:checked + .slider {
  background-color: #ff7eb3;
}

input:focus-visible + .slider {
  outline: 2px solid #ff7eb3;
  outline-offset: 2px;
}

input:checked + .slider::before {
  transform: translateX(20px);
}

.slider.round {
  border-radius: 999px;
}

.slider.round::before {
  border-radius: 50%;
}

/* Themes Grid */
.themes-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 12px;
}

.theme-card {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  position: relative;
  background: rgba(0, 0, 0, 0.18);
  border: 1px solid var(--glass-border);
  border-radius: 10px;
  padding: 10px;
  cursor: pointer;
  text-align: left;
  font-family: inherit;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.theme-card:hover {
  border-color: rgba(255, 255, 255, 0.25);
}

.theme-card.active {
  border-color: #ff7eb3;
  background: rgba(255, 126, 179, 0.08);
}

.theme-preview {
  height: 56px;
  border-radius: 6px;
  margin-bottom: 10px;
}

.theme-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.theme-name {
  font-size: 0.88rem;
  font-weight: 600;
  color: var(--text-primary);
}

.theme-req {
  font-size: 0.75rem;
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  gap: 4px;
}

.theme-check {
  position: absolute;
  top: 16px;
  right: 16px;
  color: #ffffff;
  background: rgba(0, 0, 0, 0.55);
  width: 22px;
  height: 22px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 0.72rem;
}

.empty-state {
  font-size: 0.88rem;
  color: var(--text-secondary);
  padding: 8px 0;
}

/* Updates Tab */
.app-brand-info {
  display: flex;
  align-items: center;
  gap: 14px;
}

.app-logo-small {
  width: 40px;
  height: 40px;
  object-fit: contain;
}

.update-status-row {
  padding: 12px 14px;
  background: rgba(0, 0, 0, 0.2);
  border: 1px solid var(--glass-border);
  border-radius: 9px;
}

.status-indicator {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 0.9rem;
  color: var(--text-primary);
}

.icon-spin,
.icon-available { color: #60a5fa; }
.icon-downloading { color: #ff7eb3; }
.icon-error { color: #f87171; }
.icon-success { color: #34d399; }

.updates-progress-bar {
  width: 100%;
  height: 6px;
  background: rgba(255, 255, 255, 0.08);
  border-radius: 999px;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: #ff7eb3;
  transition: width 0.2s ease;
}

.release-preview {
  background: rgba(0, 0, 0, 0.2);
  border: 1px solid var(--glass-border);
  border-radius: 9px;
  padding: 12px 14px;
}

.release-preview h4 {
  margin: 0 0 6px;
  font-size: 0.78rem;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.notes-body {
  font-size: 0.84rem;
  color: var(--text-primary);
  line-height: 1.45;
  white-space: pre-wrap;
}

.updates-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

/* Footer */
.settings-footer {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  padding-top: 4px;
}

.status-message {
  padding: 8px 14px;
  border-radius: 8px;
  font-size: 0.86rem;
  font-weight: 500;
}

.status-message.success {
  background: rgba(46, 204, 113, 0.14);
  color: #34d399;
  border: 1px solid rgba(46, 204, 113, 0.28);
}

.status-message.error {
  background: rgba(231, 76, 60, 0.14);
  color: #f87171;
  border: 1px solid rgba(231, 76, 60, 0.28);
}

.status-message.info {
  background: rgba(52, 152, 219, 0.14);
  color: #60a5fa;
  border: 1px solid rgba(52, 152, 219, 0.28);
}

/* Responsive: collapse sidebar to horizontal tabs on narrow / quarter-screen windows */
@media (max-width: 768px) {
  .settings-page {
    padding: 16px 14px 48px;
  }

  .settings-container {
    flex-direction: column;
    gap: 16px;
  }

  .settings-sidebar {
    position: static;
    width: 100%;
    box-sizing: border-box;
    padding: 10px;
    gap: 8px;
  }

  .sidebar-header {
    display: none;
  }

  .sidebar-nav {
    flex-direction: row;
    overflow-x: auto;
    gap: 6px;
    padding-bottom: 2px;
    scrollbar-width: thin;
  }

  .nav-item {
    width: auto;
    white-space: nowrap;
    padding: 8px 12px;
    flex-shrink: 0;
  }

  .nav-item.active::before {
    left: 10px;
    right: 10px;
    top: auto;
    bottom: 0;
    width: auto;
    height: 2px;
    border-radius: 2px 2px 0 0;
  }

  .card-header-row {
    flex-direction: column;
    align-items: flex-start;
  }

  .setting-row {
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
  }

  .setting-control {
    width: 100%;
    justify-content: flex-end;
  }
}
.light-mode .settings-sidebar,
.light-mode .settings-card {
  background: #ffffff;
  border-color: rgba(15, 23, 42, 0.1);
  color: #0f172a;
}

.light-mode .nav-item {
  color: #475569;
}

.light-mode .nav-item:hover,
.light-mode .nav-item.active {
  background: rgba(255, 92, 158, 0.1);
  color: #0f172a;
}

.light-mode .setting-row {
  border-color: rgba(15, 23, 42, 0.08);
}

.light-mode .btn-secondary {
  background: #f1f5f9;
  color: #0f172a;
  border-color: rgba(15, 23, 42, 0.12);
}

.light-mode .slider {
  background-color: #cbd5e1;
  box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.08);
}

.light-mode .slider::before {
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.25);
}

.light-mode input:checked + .slider {
  background-color: #ff7eb3;
  box-shadow: none;
}

.light-mode .update-status-row {
  background: #f8fafc;
  border-color: rgba(15, 23, 42, 0.1);
}

.light-mode .status-indicator {
  color: #0f172a;
}

.light-mode .updates-progress-bar {
  background: #e2e8f0;
}
</style>
