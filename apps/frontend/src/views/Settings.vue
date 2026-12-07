<script setup lang="ts">
import { ref, reactive, watch, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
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


const activeTab = ref('Account')
const tabs = ['Account', 'Profile', 'Security', 'Notifications', 'Appearance', 'Updates']

const form = reactive({
  username: '',
  email: '',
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

const changePassword = async () => {
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
        statusMessage.value = 'Passwords do not match.'
        statusType.value = 'error'
        return
    }
    // TODO: Implement password change endpoint
    statusMessage.value = 'Password change not yet implemented.'
    statusType.value = 'info'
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
      <!-- Sidebar -->
      <div class="settings-sidebar">
        <div class="sidebar-header">
          <img :src="logo" alt="VEXT Logo" class="sidebar-logo" />
        </div>
        <nav class="sidebar-nav">
          <div 
            v-for="tab in tabs" 
            :key="tab"
            class="nav-item"
            :class="{ active: activeTab === tab }"
            @click="activeTab = tab"
          >
            {{ t(`settings.tabs.${tab}`) }}
          </div>
        </nav>
      </div>

      <!-- Content -->
      <div class="settings-content">
        <h1 class="page-title">{{ t('settings.title', { tab: t(`settings.tabs.${activeTab}`) }) }}</h1>

        <!-- ACCOUNT TAB -->
        <div v-if="activeTab === 'Account'" class="tab-content">
            <div class="form-group">
            <label>{{ t('settings.account.username') }}</label>
            <div class="input-wrapper">
                <input v-model="form.username" type="text" />
            </div>
            </div>

            <div class="form-group">
            <label>{{ t('settings.account.email') }}</label>
            <div class="input-wrapper">
                <input v-model="form.email" type="email" />
            </div>
            </div>

            <div class="form-group">
            <label>{{ t('settings.account.language') }}</label>
            <div class="input-wrapper">
                <select v-model="form.language">
                <option value="English">English</option>
                <option value="French">Français</option>
                <option value="Spanish">Español</option>
                </select>
                <i class="fas fa-chevron-down input-icon"></i>
            </div>
            </div>

            <div class="section-label">Compte Steam (OpenID 2.0 + Scan local)</div>
            <div class="toggle-item" style="margin-bottom: 12px;">
                <div class="toggle-info">
                    <span class="toggle-label">
                        <i class="fab fa-steam" style="color:#66c0f4; margin-right:6px;"></i>
                        {{ userStore.user?.steam_id ? (userStore.user?.steam_username || 'Compte Steam lié') : 'Aucun compte Steam lié' }}
                    </span>
                    <span class="toggle-desc">
                        {{ userStore.user?.steam_id ? `SteamID64 : ${userStore.user.steam_id} (synchronisé avec le scan local)` : 'Liez votre compte Steam pour synchroniser toute votre bibliothèque (en plus du scan local).' }}
                    </span>
                </div>
                <div>
                    <button v-if="userStore.user?.steam_id" type="button" class="remove-btn" @click="unlinkSteamAccount">
                        Délier
                    </button>
                    <button v-else type="button" class="btn-check-updates" @click="linkSteamAccount" :disabled="isLinkingSteam">
                        <i class="fab fa-steam"></i> {{ isLinkingSteam ? 'Connexion...' : 'Se connecter avec Steam' }}
                    </button>
                </div>
            </div>

            <div class="section-label">Compte Epic Games (OAuth + Scan local)</div>
            <div class="toggle-item" style="margin-bottom: 12px;">
                <div class="toggle-info">
                    <span class="toggle-label">
                        <i class="fas fa-bolt" style="color:#a78bfa; margin-right:6px;"></i>
                        {{ userStore.user?.epic_id ? (userStore.user?.epic_username || 'Compte Epic Games lié') : 'Aucun compte Epic Games lié' }}
                    </span>
                    <span class="toggle-desc">
                        {{ userStore.user?.epic_id ? 'Synchronisé avec votre bibliothèque Epic Games Launcher.' : 'Connectez Epic Games pour synchroniser vos jeux installés.' }}
                    </span>
                </div>
                <div>
                    <button v-if="userStore.user?.epic_id" type="button" class="remove-btn" @click="unlinkEpicAccount">
                        Délier
                    </button>
                    <button v-else type="button" class="btn-check-updates" @click="linkEpicAccount" :disabled="isLinkingEpic">
                        <i class="fas fa-bolt"></i> {{ isLinkingEpic ? 'Connexion...' : 'Se connecter avec Epic Games' }}
                    </button>
                </div>
            </div>

            <div class="section-label">Compte EA App (Scan local)</div>
            <div class="toggle-item" style="margin-bottom: 12px;">
                <div class="toggle-info">
                    <span class="toggle-label">
                        <i class="fas fa-gamepad" style="color:#ff4747; margin-right:6px;"></i>
                        {{ userStore.user?.ea_id ? (userStore.user?.ea_username || 'Compte EA App lié') : 'Aucun compte EA App lié' }}
                    </span>
                    <span class="toggle-desc">
                        {{ userStore.user?.ea_id ? 'Synchronisé avec vos jeux EA App / Origin locaux.' : 'Connectez EA App pour détecter automatiquement vos jeux EA.' }}
                    </span>
                </div>
                <div>
                    <button v-if="userStore.user?.ea_id" type="button" class="remove-btn" @click="unlinkEaAccount">
                        Délier
                    </button>
                    <button v-else type="button" class="btn-check-updates" @click="linkEaAccount" :disabled="isLinkingEa">
                        <i class="fas fa-gamepad"></i> {{ isLinkingEa ? 'Connexion...' : 'Connecter EA App' }}
                    </button>
                </div>
            </div>

            <div class="section-label">Bibliothèques (disques d'installation)</div>
            <p class="toggle-desc" style="margin: 0 0 10px;">
                Comme les dossiers de bibliothèque de Steam : ajoute plusieurs disques et choisis-en un à chaque installation.
                Les jeux VEXT vont dans VextLibrary\vextapps\common, et les jeux Steam installés via Vext dans la bibliothèque Steam
                du même disque (créée automatiquement si besoin).
            </p>
            <div v-if="libraries.length === 0" class="toggle-item" style="margin-bottom: 12px;">
                <div class="toggle-info">
                    <span class="toggle-label">Aucun disque configuré (demandé à la première installation)</span>
                </div>
            </div>
            <div v-for="lib in libraries" :key="lib" class="toggle-item" style="margin-bottom: 8px;">
                <div class="toggle-info">
                    <span class="toggle-label">
                        <i class="fas fa-hdd" style="color:#4a9eff; margin-right:6px;"></i>
                        {{ lib }}
                        <i v-if="isDefaultLibrary(lib)" class="fas fa-star" style="color:#f5c518; margin-left:6px;" title="Disque par défaut"></i>
                    </span>
                    <span class="toggle-desc">{{ libraryFreeSpace(lib) }}</span>
                </div>
                <div style="display:flex; gap:8px;">
                    <button v-if="!isDefaultLibrary(lib)" type="button" class="btn-check-updates" @click="makeDefaultLibrary(lib)">Par défaut</button>
                    <button v-if="libraries.length > 1" type="button" class="btn-check-updates" @click="dropLibrary(lib)">Retirer</button>
                </div>
            </div>
            <button type="button" class="btn-check-updates" style="margin-bottom: 12px;" @click="changeInstallDrive">
                <i class="fas fa-plus"></i> Ajouter un disque
            </button>

            <div class="section-label">Application (Bureau)</div>
            <div class="toggle-group">
                <div class="toggle-item">
                    <div class="toggle-info">
                        <span class="toggle-label">Réduire dans la barre des tâches à la fermeture</span>
                        <span class="toggle-desc">Garde VEXT actif en arrière-plan lorsque vous fermez la fenêtre.</span>
                    </div>
                    <label class="switch">
                        <input type="checkbox" v-model="minimizeToTray" @change="toggleMinimizeToTray">
                        <span class="slider round"></span>
                    </label>
                </div>
                <div class="toggle-item">
                    <div class="toggle-info">
                        <span class="toggle-label">Lancer VEXT au démarrage de Windows</span>
                        <span class="toggle-desc">Démarre automatiquement VEXT à l'ouverture de votre session Windows.</span>
                    </div>
                    <label class="switch">
                        <input type="checkbox" v-model="autoStart" @change="toggleAutoStart">
                        <span class="slider round"></span>
                    </label>
                </div>
            </div>
        </div>

        <!-- PROFILE TAB -->
        <div v-if="activeTab === 'Profile'" class="tab-content">
            <div class="form-group">
                <label>{{ t('settings.account.bio') }}</label>
                <div class="input-wrapper">
                    <textarea v-model="form.bio" rows="4" placeholder="Tell us about yourself..."></textarea>
                </div>
            </div>
            
            <div class="section-label">{{ t('settings.account.social_links') }}</div>
            <div class="form-group">
                <label>{{ t('settings.account.twitter') }}</label>
                <div class="input-wrapper">
                    <input v-model="form.social_links.twitter" type="text" placeholder="@username" />
                </div>
            </div>
            <div class="form-group">
                <label>{{ t('settings.account.discord') }}</label>
                <div class="input-wrapper">
                    <input v-model="form.social_links.discord" type="text" placeholder="username#0000" />
                </div>
            </div>
            <div class="form-group">
                <label>{{ t('settings.account.website') }}</label>
                <div class="input-wrapper">
                    <input v-model="form.social_links.website" type="text" placeholder="https://example.com" />
                </div>
            </div>
        </div>

        <!-- SECURITY TAB -->
        <div v-if="activeTab === 'Security'" class="tab-content">
            <div class="form-group">
                <label>{{ t('settings.security.current_password') }}</label>
                <div class="input-wrapper">
                    <input v-model="passwordForm.currentPassword" type="password" />
                </div>
            </div>
            <div class="form-group">
                <label>{{ t('settings.security.new_password') }}</label>
                <div class="input-wrapper">
                    <input v-model="passwordForm.newPassword" type="password" />
                </div>
            </div>
            <div class="form-group">
                <label>{{ t('settings.security.confirm_password') }}</label>
                <div class="input-wrapper">
                    <input v-model="passwordForm.confirmPassword" type="password" />
                </div>
            </div>
            <button class="save-btn" @click="changePassword">{{ t('settings.security.update_btn') }}</button>
        </div>



        <!-- NOTIFICATIONS TAB -->
        <div v-if="activeTab === 'Notifications'" class="tab-content">
            <div class="section-label">{{ t('settings.notifications.section_title') }}</div>
            <div class="toggle-group">
                <div class="toggle-item">
                    <div class="toggle-info">
                        <span class="toggle-label">{{ t('settings.notifications.email_updates') }}</span>
                        <span class="toggle-desc">{{ t('settings.notifications.email_updates_desc') }}</span>
                    </div>
                    <label class="switch">
                        <input type="checkbox" v-model="form.notification_preferences.email_updates">
                        <span class="slider round"></span>
                    </label>
                </div>

                <div class="toggle-item">
                    <div class="toggle-info">
                        <span class="toggle-label">{{ t('settings.notifications.push_notifications') }}</span>
                        <span class="toggle-desc">{{ t('settings.notifications.push_notifications_desc') }}</span>
                    </div>
                    <label class="switch">
                        <input type="checkbox" v-model="form.notification_preferences.push_notifications">
                        <span class="slider round"></span>
                    </label>
                </div>

                <div class="toggle-item">
                    <div class="toggle-info">
                        <span class="toggle-label">{{ t('settings.notifications.marketing_emails') }}</span>
                        <span class="toggle-desc">{{ t('settings.notifications.marketing_emails_desc') }}</span>
                    </div>
                    <label class="switch">
                        <input type="checkbox" v-model="form.notification_preferences.marketing_emails">
                        <span class="slider round"></span>
                    </label>
                </div>
            </div>
        </div>

        <!-- APPEARANCE TAB -->
        <div v-if="activeTab === 'Appearance'" class="tab-content">
            <div class="section-label">{{ t('settings.appearance.display_mode') }}</div>
            <div class="toggle-group">
                <div class="toggle-item">
                    <div class="toggle-info">
                        <span class="toggle-label">{{ t('settings.appearance.dark_mode') }}</span>
                        <span class="toggle-desc">{{ t('settings.appearance.dark_mode_desc') }}</span>
                    </div>
                    <label class="switch">
                        <input type="checkbox" :checked="themeStore.darkMode" @change="themeStore.toggleDarkMode()">
                        <span class="slider round"></span>
                    </label>
                </div>
            </div>

            <div class="section-label">{{ t('settings.appearance.themes') }}</div>
            <div class="themes-grid">
                <div 
                    v-for="theme in availableThemes" 
                    :key="theme.id" 
                    class="theme-card"
                    :class="{ active: themeStore.currentTheme === theme.id }"
                    @click="selectTheme(theme.id)"
                >
                    <div class="theme-preview" :style="{ background: theme.previewColor }"></div>
                    <div class="theme-info">
                        <div class="theme-name">{{ theme.name }}</div>
                        <div v-if="theme.requiredItem" class="theme-req">
                            <i class="fas fa-lock" style="font-size: 0.8em; margin-right: 5px;"></i> {{ theme.requiredItem }}
                        </div>
                    </div>
                </div>
            </div>

            <div class="section-label">{{ t('settings.appearance.community_plugins') }}</div>
            <div class="plugins-list">
                <div v-if="themeStore.plugins.length === 0" class="empty-plugins">
                    {{ t('settings.appearance.no_plugins') }}
                </div>
                <div v-for="(plugin, index) in themeStore.plugins" :key="index" class="plugin-item">
                    <div class="plugin-details">
                        <span class="plugin-name">{{ plugin.name }}</span>
                        <span class="plugin-version">v{{ plugin.version }}</span>
                    </div>
                    <div class="plugin-actions">
                         <button class="remove-btn" @click="themeStore.removePlugin(Number(index))">{{ t('settings.appearance.remove') }}</button>
                    </div>
                </div>
                <button class="add-plugin-btn" @click="addNewPlugin()">{{ t('settings.appearance.install_plugin') }}</button>
            </div>
        </div>

        <!-- UPDATES TAB -->
        <div v-if="activeTab === 'Updates'" class="tab-content">
            <div class="updates-card">
                <div class="app-brand-info">
                    <img :src="logo" alt="VEXT" class="app-logo-small" />
                    <div>
                        <h3 class="app-name">{{ t('settings.updates.client_name') }}</h3>
                        <div class="app-version-badge">Version v{{ appVersion }} &bull; {{ t('settings.updates.channel') }}</div>
                    </div>
                </div>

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
                        class="btn-check-updates" 
                        :disabled="updaterStore.status === 'checking' || updaterStore.status === 'downloading'" 
                        @click="updaterStore.checkForUpdates(false)"
                    >
                        <i class="fas fa-sync-alt" :class="{ 'fa-spin': updaterStore.status === 'checking' }"></i>
                        {{ t('settings.updates.check_btn') }}
                    </button>

                    <button 
                        v-if="updaterStore.status === 'available'" 
                        class="btn-install-now" 
                        @click="updaterStore.startUpdate()"
                    >
                        <i class="fas fa-download"></i> {{ t('settings.updates.install_btn', { version: updaterStore.updateInfo?.version }) }}
                    </button>
                </div>
            </div>
        </div>

        <button v-if="activeTab !== 'Security' && activeTab !== 'Updates'" class="save-btn" @click="saveChanges" :disabled="userStore.isLoading">
          {{ userStore.isLoading ? t('settings.saving') : t('settings.save_btn') }}
        </button>
        
        <div v-if="statusMessage" class="status-message" :class="statusType">
          {{ statusMessage }}
        </div>
      </div>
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
  padding: 40px 40px 80px;
  font-family: 'Inter', sans-serif;
  color: var(--text-primary);
  position: relative;
  box-sizing: border-box;
}

.settings-container {
  display: flex;
  align-items: flex-start;
  width: 100%;
  max-width: 920px;
  min-height: 560px;
  background: transparent;
  gap: 40px;
}

/* Sidebar */
.settings-sidebar {
  width: 250px;
  flex-shrink: 0;
  background: var(--glass-bg);
  border-radius: 20px;
  padding: 30px 0;
  display: flex;
  flex-direction: column;
  backdrop-filter: blur(10px);
  border: 1px solid var(--glass-border);
}

.sidebar-header {
  padding: 0 30px 40px;
  display: flex;
  justify-content: center;
}

.sidebar-logo {
  width: 60px;
  height: 60px;
  filter: drop-shadow(0 0 10px rgba(255, 126, 179, 0.3));
}

.sidebar-nav {
  display: flex;
  flex-direction: column;
  background: transparent;  
}

.nav-item {
  padding: 15px 30px;
  cursor: pointer;
  color: var(--text-secondary);
  font-weight: 500;
  transition: all 0.3s ease;
  position: relative;
  font-size: 1.1rem;
}

.nav-item:hover {
  color: var(--text-primary);
  background: var(--glass-border);
}

.nav-item.active {
  color: var(--text-primary);
  font-weight: 600;
}

.nav-item.active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 4px;
  background: #ff7eb3;
  box-shadow: 0 0 10px #ff7eb3;
}

/* Content */
.settings-content {
  flex: 1;
  padding: 20px 0;
  width: 100%; /* Ensure full width */
}

.page-title {
  font-size: 2rem;
  font-weight: 700;
  margin-bottom: 40px;
  text-transform: uppercase;
  letter-spacing: 1px;
}

.form-group {
  margin-bottom: 25px;
}

.form-group label {
  display: block;
  color: #8a8a9b;
  margin-bottom: 10px;
  font-size: 0.95rem;
}

.input-wrapper {
  position: relative;
  background: var(--glass-bg);
  border-radius: 12px;
  border: 1px solid var(--glass-border);
  display: flex;
  align-items: center;
  transition: border-color 0.3s;
}

.input-wrapper:focus-within {
  border-color: #ff7eb3;
}

.input-wrapper input,
.input-wrapper select,
.input-wrapper textarea {
  width: 100%;
  background: transparent;
  border: none;
  padding: 15px 20px;
  color: var(--text-primary);
  font-size: 1rem;
  font-family: inherit;
  outline: none;
  appearance: none;
  resize: none; /* For textarea */
}

/* Fix for invisible text in dropdown options */
.input-wrapper select option {
    background-color: var(--bg-secondary);
    color: var(--text-primary);
}


.change-link {
  color: #ff7eb3;
  padding: 0 20px;
  cursor: pointer;
  font-weight: 600;
  white-space: nowrap;
}

.input-icon {
  padding: 0 20px;
  color: #8a8a9b;
  pointer-events: none;
}

.save-btn {
  margin-top: 20px;
  width: 100%;
  padding: 15px;
  background: #ff7eb3;
  border: none;
  border-radius: 12px;
  color: white;
  font-weight: 700;
  font-size: 1.1rem;
  cursor: pointer;
  transition: all 0.3s;
  text-transform: uppercase;
  letter-spacing: 1px;
}

.save-btn:hover {
  background: #ff5c9e;
  box-shadow: 0 0 20px rgba(255, 126, 179, 0.4);
  transform: translateY(-2px);
}

.save-btn:disabled {
    opacity: 0.7;
    cursor: not-allowed;
}

.status-message {
  margin-top: 15px;
  padding: 10px;
  border-radius: 8px;
  text-align: center;
  font-weight: 500;
}

.status-message.success {
  background: rgba(46, 204, 113, 0.2);
  color: #2ecc71;
  border: 1px solid rgba(46, 204, 113, 0.3);
}

.status-message.error {
  background: rgba(231, 76, 60, 0.2);
  color: #e74c3c;
  border: 1px solid rgba(231, 76, 60, 0.3);
}

.status-message.info {
  background: rgba(52, 152, 219, 0.2);
  color: #3498db;
  border: 1px solid rgba(52, 152, 219, 0.3);
}

.section-label {
    color: var(--text-primary);
    font-size: 1.1rem;
    font-weight: 600;
    margin-bottom: 20px;
    margin-top: 30px;
    border-bottom: 1px solid var(--glass-border);
    padding-bottom: 10px;
}

/* Toggle Switch */
.toggle-group {
    display: flex;
    flex-direction: column;
    gap: 20px;
}

.toggle-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 15px;
    padding: 15px;
    background: var(--glass-bg);
    border-radius: 12px;
    border: 1px solid var(--glass-border);
}

.toggle-info {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding-right: 16px;
}

.toggle-label {
    font-weight: 600;
    color: var(--text-primary);
}

.toggle-desc {
    font-size: 0.85rem;
    color: var(--text-secondary);
}

.switch {
  position: relative;
  display: inline-block;
  width: 50px;
  height: 26px;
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
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: #2c2c3a;
  transition: .4s;
}

.slider:before {
  position: absolute;
  content: "";
  height: 20px;
  width: 20px;
  left: 3px;
  bottom: 3px;
  background-color: white;
  transition: .4s;
}

input:checked + .slider {
  background-color: #ff7eb3;
}

input:focus + .slider {
  box-shadow: 0 0 1px #ff7eb3;
}

input:checked + .slider:before {
  transform: translateX(24px);
}

/* Rounded sliders */
.slider.round {
  border-radius: 34px;
}

.slider.round:before {
  border-radius: 50%;
}

/* Themes Grid */
.themes-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
    gap: 20px;
}

.theme-card {
    background: var(--bg-secondary);
    border: 2px solid transparent;
    border-radius: 12px;
    overflow: hidden;
    cursor: pointer;
    transition: all 0.3s ease;
    padding: 10px;
}

.theme-card:hover {
    transform: translateY(-5px);
    border-color: var(--accent-color);
}

.theme-card.active {
    border-color: var(--accent-color);
    box-shadow: 0 0 15px var(--accent-glow);
}

.theme-preview {
    height: 80px;
    border-radius: 8px;
    margin-bottom: 10px;
    box-shadow: inset 0 0 10px rgba(0,0,0,0.2);
}

.theme-info {
    text-align: center;
}

.theme-name {
    font-weight: 600;
    color: var(--text-primary);
}

.theme-req {
    font-size: 0.75rem;
    color: var(--text-secondary);
    margin-top: 5px;
}

/* Plugins */
.plugins-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
}

.plugin-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 15px;
    background: var(--bg-secondary);
    border-radius: 8px;
    border: 1px solid var(--border-color);
}

.plugin-details {
    display: flex;
    flex-direction: column;
}

.plugin-name {
    font-weight: 600;
    color: var(--text-primary);
}

.plugin-version {
    font-size: 0.8rem;
    color: var(--text-secondary);
}

.remove-btn {
    background: rgba(231, 76, 60, 0.2);
    color: #e74c3c;
    border: 1px solid rgba(231, 76, 60, 0.3);
    padding: 6px 12px;
    font-size: 0.8rem;
    border-radius: 8px;
    cursor: pointer;
    font-weight: 600;
    transition: all 0.2s;
}

.remove-btn:hover {
    background: rgba(231, 76, 60, 0.4);
}

.add-plugin-btn {
    margin-top: 15px;
    background: transparent;
    border: 2px dashed var(--glass-border);
    color: var(--text-secondary);
    padding: 15px;
    border-radius: 10px;
    cursor: pointer;
    font-weight: 600;
    transition: all 0.2s;
}

.add-plugin-btn:hover {
    border-color: var(--accent-color);
    color: var(--accent-color);
}

/* Updates Tab */
.updates-card {
    background: rgba(30, 25, 45, 0.6);
    border: 1px solid rgba(255, 126, 179, 0.2);
    border-radius: 12px;
    padding: 24px;
    display: flex;
    flex-direction: column;
    gap: 20px;
}

.app-brand-info {
    display: flex;
    align-items: center;
    gap: 16px;
    padding-bottom: 16px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}

.app-logo-small {
    width: 48px;
    height: 48px;
    object-fit: contain;
}

.app-name {
    margin: 0;
    font-size: 1.15rem;
    color: white;
    font-weight: 700;
}

.app-version-badge {
    font-size: 0.85rem;
    color: #ff7eb3;
    font-weight: 500;
    margin-top: 4px;
}

.update-status-row {
    padding: 14px 18px;
    background: rgba(0, 0, 0, 0.25);
    border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.06);
}

.status-indicator {
    display: flex;
    align-items: center;
    gap: 12px;
    font-size: 0.95rem;
    color: #d1d5db;
}

.icon-spin { color: #7afcff; font-size: 1.1rem; }
.icon-available { color: #7afcff; font-size: 1.2rem; }
.icon-downloading { color: #ff7eb3; font-size: 1.2rem; }
.icon-error { color: #ef4444; font-size: 1.1rem; }
.icon-success { color: #00e676; font-size: 1.1rem; }

.updates-progress-bar {
    width: 100%;
    height: 8px;
    background: rgba(255, 255, 255, 0.08);
    border-radius: 4px;
    overflow: hidden;
}

.progress-fill {
    height: 100%;
    background: linear-gradient(90deg, #ff7eb3, #7afcff);
    transition: width 0.2s ease;
    box-shadow: 0 0 10px rgba(122, 252, 255, 0.5);
}

.release-preview {
    background: rgba(0, 0, 0, 0.3);
    border: 1px solid rgba(255, 255, 255, 0.06);
    border-radius: 8px;
    padding: 14px;
}
.release-preview h4 {
    margin: 0 0 8px 0;
    font-size: 0.8rem;
    color: #ff7eb3;
    text-transform: uppercase;
    letter-spacing: 0.5px;
}
.notes-body {
    font-size: 0.84rem;
    color: #cbd5e1;
    line-height: 1.45;
    white-space: pre-wrap;
}

.updates-actions {
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
    margin-top: 8px;
}

.btn-check-updates {
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.15);
    color: white;
    padding: 10px 20px;
    border-radius: 8px;
    font-size: 0.9rem;
    font-weight: 600;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 8px;
    transition: all 0.2s;
}
.btn-check-updates:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.15);
    border-color: rgba(255, 255, 255, 0.3);
}
.btn-check-updates:disabled {
    opacity: 0.6;
    cursor: not-allowed;
}

.btn-install-now {
    background: linear-gradient(135deg, #ff7eb3, #ff5c9e);
    border: none;
    color: white;
    padding: 10px 22px;
    border-radius: 8px;
    font-size: 0.9rem;
    font-weight: 700;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 8px;
    box-shadow: 0 0 15px rgba(255, 126, 179, 0.4);
    transition: all 0.2s;
}
.btn-install-now:hover {
    box-shadow: 0 0 22px rgba(255, 126, 179, 0.7);
    transform: translateY(-1px);
}
</style>
