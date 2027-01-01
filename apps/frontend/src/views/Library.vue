<script setup lang="ts">
import { requestGameToken } from '../utils/authSession'
import { avatarSrc, onAvatarError } from '@/utils/avatar'
import { ref, onMounted, onUnmounted, computed, watch, nextTick } from 'vue'
import { useGameStore } from '../stores/gameStore'
import { useCategoryStore } from '../stores/categoryStore'
import { useFriendsStore } from '../stores/friendsStore'
import { useUserStore } from '../stores/userStore'
import { useAlertStore } from '../stores/alertStore'
import { useGroupStore } from '../stores/groupStore'
import { useDownloadStore } from '../stores/downloadStore'
import { statsService } from '../services/stats.service'
import axios from 'axios'
import InstallPathSelector from '../components/InstallPathSelector.vue'
import { useRouter } from 'vue-router'
import { useContextMenuStore, type ContextMenuItem } from '../stores/contextMenuStore'
import { getLibraries, getDefaultLibrary, addLibrary } from '../utils/vextLibraries'
import UserAutocomplete from '../components/UserAutocomplete.vue'
import FriendProfileModal from '../components/FriendProfileModal.vue'
import UsernameLabel from '../components/UsernameLabel.vue'
import { displayName } from '../utils/username'
import { buildGameInviteMessage, canInviteToGame, sendGameInvite } from '../services/gameInvite'
import { currentGame, presenceTracker } from '../services/presenceTracker'
import { ensureCanLaunch, findLaunchBlocker, isGameRunning } from '../services/gameSession'
import { coverPlaceholder } from '../utils/gameCover'
import FadeImage from '../components/ui/FadeImage.vue'
import { useDelayedFlag } from '../composables/useDelayedFlag'
import tauriAPI from '../tauri-adapter';
import { vextUpdates, checkVextUpdate, checkAllVextUpdates, hasVextUpdate } from '../utils/vextGameUpdates'

const gameStore = useGameStore()
const categoryStore = useCategoryStore()
const friendsStore = useFriendsStore()
const userStore = useUserStore()
const alertStore = useAlertStore()
const groupStore = useGroupStore()
const downloadStore = useDownloadStore()
const selectedFriendProfile = ref<any | null>(null)

const showAddGameModal = ref(false)
const newGameKey = ref('')
const newGameName = ref('')
const redeemPlatform = ref<'auto' | 'vext' | 'steam' | 'epic' | 'ea'>('auto')

const detectKeyPlatform = (raw: string): 'vext' | 'steam' | 'epic' | 'ea' => {
  const k = raw.trim().toUpperCase()
  if (/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(k)) return 'vext'
  if (/^[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(k)) return 'steam'
  if (/^[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(k)) return 'epic'
  if (/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(k)) return 'ea'
  return 'vext'
}

const resolvedRedeemPlatform = computed(() =>
  redeemPlatform.value === 'auto' ? detectKeyPlatform(newGameKey.value) : redeemPlatform.value
)
const pathSelector = ref<InstanceType<typeof InstallPathSelector> | null>(null)
const searchQuery = ref('')
const showAllGames = ref(false) // false = sections Installés / Non installés, true = liste unique
const scrollAreaRef = ref<HTMLElement | null>(null)
let activeCardObserver: IntersectionObserver | null = null
const pendingTimeouts: number[] = []
const scheduleTimeout = (fn: () => void, ms: number) => {
  const id = window.setTimeout(() => {
    const idx = pendingTimeouts.indexOf(id)
    if (idx !== -1) pendingTimeouts.splice(idx, 1)
    fn()
  }, ms)
  pendingTimeouts.push(id)
}

// Social Sidebar State
const newFriendUsername = ref('')
const isAddingFriend = ref(false)
const showAddFriendInput = ref(false)
const showFilterMenu = ref(false)
const currentFriendFilter = ref<'all' | 'online' | 'in-game'>('all')
const friendSearchQuery = ref('')
const showGroupsPanel = ref(false)
const expandedGroupId = ref<string | null>(null)
import { useChatStore } from '../stores/chatStore'
const chatStore = useChatStore()

// Installation state
const installingGameId = ref<string | null>(null)
// État de lancement affiché directement sur la cover (pas de pop-up)
const launchState = ref<{ key: string; status: 'launching' | 'failed'; utility?: boolean } | null>(null)
const installProgress = ref({
  progress: 0,
  speed: '',
  downloaded: '',
  total: '',
  eta: '',
  type: 'download'
})

function onImageLoad(e: Event) {
  const target = e.target as HTMLImageElement
  if (!target) return
  const w = target.naturalWidth
  const h = target.naturalHeight
  // Image non-poster (paysage) ou basse résolution : affichée entière (contain) sur un fond flouté
  // de la même image, au lieu d'être étirée en "cover" (ce qui la rendait très floue).
  const isLandscape = w > h * 1.1
  const isLowRes = w < 300
  target.classList.toggle('is-landscape', isLandscape || isLowRes)
  const poster = target.parentElement
  if (poster) {
    poster.style.setProperty('--poster-bg', isLandscape || isLowRes ? `url("${target.currentSrc || target.src}")` : 'none')
  }
}

/**
 * Cover failed to load: try the landscape header once, then the generated cover.
 * The artwork fallback chain itself (Steam, SteamGridDB) runs server-side and is cached.
 */
function onImageError(e: Event, game: any) {
  const target = e.target as HTMLImageElement
  if (!target) return
  const header = game?.fallback_header_url
  if (header && !target.dataset.headerTried && target.src !== header) {
    target.dataset.headerTried = '1'
    target.src = header
    return
  }
  const placeholder = coverPlaceholder(game?.game_name)
  if (target.src === placeholder) return
  target.classList.remove('is-landscape')
  target.parentElement?.style.setProperty('--poster-bg', 'none')
  target.src = placeholder
}

/** Image to display for a game, or null while its artwork is still being resolved. */
function gameCoverSrc(game: any): string | null {
  if (game?.cover_pending) return null
  return game?.image_url || coverPlaceholder(game?.game_name)
}

// The friends spinner only appears if the very first load is slow
const showFriendsSpinner = useDelayedFlag(() => friendsStore.loading)

onMounted(async () => {
  await Promise.allSettled([
    gameStore.fetchMyGames(),
    gameStore.scanSteamGames(),
    gameStore.scanEpicGames(),
    categoryStore.fetchCategories(),
    friendsStore.fetchFriends(),
    groupStore.fetchMyGroups()
  ])
  groupStore.setupWebSocketListeners()

  // Mises à jour des jeux Vext installés : au chargement, puis toutes les 10 min et au retour sur la fenêtre
  void refreshVextUpdates()
  vextUpdateTimer = window.setInterval(() => { void refreshVextUpdates() }, 10 * 60 * 1000)
  window.addEventListener('focus', onWindowFocus)

  // Setup Tauri listeners
  // Safe to call, internal check handles it
  tauriAPI.onInstallProgress((data: any) => {
      if (installingGameId.value) {
        installProgress.value = {
          progress: data.progress,
          speed: data.speed || '',
          downloaded: data.downloaded || '',
          total: data.total || '',
          eta: data.eta || '',
          type: data.type || 'download'
        }
      }
  })

  tauriAPI.onInstallComplete(async (data: any) => {
      const gid = String(data.gameId ?? data.game_id ?? '')
      const localGame = gameStore.myGames.find((g: any) => (String(g._id) === gid || g.folder_name === gid))
      if (localGame) {
        localGame.installed = true
        localGame.status = 'installed'
      }
      installingGameId.value = null
      try {
        await gameStore.fetchMyGames()
        if (localGame?.folder_name) void checkVextUpdate(localGame.folder_name)
      } catch (error) {
        console.error('Failed to refresh installed games:', error)
      }
  })
})

// Computed Properties
const filteredGames = computed(() => {
  let games = gameStore.allUnifiedGames || []

  if (searchQuery.value) {
    const query = searchQuery.value.toLowerCase()
    games = games.filter((g: any) => (g.game_name || g.name || '').toLowerCase().includes(query))
  }

  return games
})

watch(
  () => [downloadStore.active?.id, searchQuery.value, showAllGames.value, filteredGames.value.length],
  async () => {
    activeCardObserver?.disconnect()
    activeCardObserver = null
    await nextTick()
    const el = scrollAreaRef.value?.querySelector('[data-active-download-card]')
    if (!el) {
      downloadStore.setActiveCardVisible(false)
      return
    }
    activeCardObserver = new IntersectionObserver(
      (entries) => {
        downloadStore.setActiveCardVisible(!!entries[0]?.isIntersecting)
      },
      { root: scrollAreaRef.value, threshold: 0.1 }
    )
    activeCardObserver.observe(el)
  },
  { immediate: true }
)

onUnmounted(() => {
  activeCardObserver?.disconnect()
  activeCardObserver = null
  downloadStore.setActiveCardVisible(false)
})

// Sections affichées dans la grille : Installés / Non installés, ou une seule liste « Tous les jeux »
const gridSections = computed(() => {
  const games = filteredGames.value
  if (showAllGames.value) {
    return [{ key: 'all', title: 'Tous les jeux', icon: 'fa-th', games }]
  }
  return [
    { key: 'installed', title: 'Installés', icon: 'fa-check-circle', games: games.filter((g: any) => g.installed) },
    { key: 'uninstalled', title: 'Non installés', icon: 'fa-download', games: games.filter((g: any) => !g.installed) }
  ].filter(section => section.games.length > 0)
})

const recentlyPlayed = computed(() => {
  return (gameStore.allUnifiedGames || []).filter((g: any) => g.installed).slice(0, 3)
})

const featuredLibrary = computed(() => {
    // Only show games marked as favorite
    return (gameStore.myGames || []).filter((g: any) => g.favorite)
})

const filteredFriends = computed(() => {
  let friends = friendsStore.friends
  
  if (currentFriendFilter.value === 'online') {
    friends = friends.filter(f => f.status === 'online' || f.status === 'in-game')
  } else if (currentFriendFilter.value === 'in-game') {
    friends = friends.filter(f => f.status === 'in-game')
  }

  const q = friendSearchQuery.value.trim().toLowerCase()
  if (q) {
    friends = friends.filter((f: any) => (f.username || '').toLowerCase().includes(q))
  }
  
  return friends
})

// Actions
const openRedeemUrl = async (url: string) => {
  if ((window as any).__TAURI__ || (window as any).__TAURI_INTERNALS__) {
    await tauriAPI.openExternalUrl(url)
  } else {
    window.open(url, '_blank', 'noopener')
  }
}

const handleAddGame = async () => {
  const cleanKey = newGameKey.value.trim()
  if (!cleanKey) return
  const platform = resolvedRedeemPlatform.value

  if (platform !== 'vext') {
    try { await navigator.clipboard?.writeText(cleanKey) } catch {}
    if (platform === 'steam') {
      await openRedeemUrl(`https://store.steampowered.com/account/registerkey?key=${encodeURIComponent(cleanKey)}`)
      alertStore.showAlert({
        title: 'Activation Steam',
        message: 'Page Steam ouverte avec votre clé pré-remplie. Validez sur Steam pour l’ajouter à votre bibliothèque.',
        type: 'success'
      })
      scheduleTimeout(() => gameStore.scanSteamGames(true), 8000)
    } else if (platform === 'epic') {
      await openRedeemUrl(`https://store.epicgames.com/redeem?code=${encodeURIComponent(cleanKey)}`)
      alertStore.showAlert({
        title: 'Activation Epic Games',
        message: 'Page Epic Games ouverte avec votre code pré-rempli.',
        type: 'success'
      })
    } else if (platform === 'ea') {
      await openRedeemUrl('https://www.ea.com/redeem')
      alertStore.showAlert({
        title: 'Activation EA App',
        message: 'Clé copiée dans le presse-papiers ! Collez-la sur la page EA qui vient de s’ouvrir.',
        type: 'success'
      })
    }
    showAddGameModal.value = false
    newGameKey.value = ''
    newGameName.value = ''
    redeemPlatform.value = 'auto'
    return
  }

  try {
    const response = await axios.post('/game-ownership/redeem-key', {
        key: cleanKey,
        gameName: newGameName.value
    })
    
    if (response.status === 200 || response.status === 201) {
      alertStore.showAlert({
        title: 'Success',
        message: 'Game added successfully!',
        type: 'success'
      })
      showAddGameModal.value = false
      newGameKey.value = ''
      newGameName.value = ''
      await Promise.all([
        gameStore.fetchMyGames(),
        gameStore.fetchHomeData()
      ])
    } else {
      alertStore.showAlert({
        title: 'Error',
        message: response.data.message || 'Error adding game',
        type: 'error'
      })
    }
  } catch (error: any) {
    alertStore.showAlert({
      title: 'Error',
      message: error.response?.data?.message || 'Network error',
      type: 'error'
    })
  }
}

const installGame = async (game: any) => {
  if (!await alertStore.showConfirm({
    title: 'Install Game',
    message: `Install ${game.game_name}?`,
    type: 'info',
    confirmText: 'Install',
    cancelText: 'Cancel'
  })) return

  try {
    if (!(window as any).__TAURI__ && !(window as any).__TAURI_INTERNALS__) {
      alertStore.showAlert({
        title: 'Error',
        message: 'Installation requires App',
        type: 'error'
      })
      return
    }

    const installPath = await chooseLibrary()
    if (!installPath) return

    const gameId = game._id || game.folder_name
    // Adresse de téléchargement à jour (build hébergé sur le VPS), sinon celle de la fiche
    let downloadUrl = game.zipUrl
    let version = game.version || ''
    try {
      const m = await axios.get(`/games/${game.folder_name || gameId}/manifest`)
      downloadUrl = m.data.downloadUrl || m.data.zipUrl || downloadUrl
      version = m.data.version || version
    } catch { /* on garde l'adresse de la fiche */ }
    if (!downloadUrl) throw new Error('Aucun fichier de téléchargement disponible pour ce jeu')

    downloadStore.enqueue({
      id: String(gameId),
      name: game.game_name || game.name || String(gameId),
      platform: 'vext',
      folderName: game.folder_name || String(gameId),
      installPath,
      downloadUrl,
      version
    })
  } catch (error: any) {
    installingGameId.value = null
    alertStore.showAlert({
      title: 'Installation Error',
      message: typeof error === 'string' ? error : (error?.message || 'Installation error'),
      type: 'error'
    })
  }
}

// --- Mises à jour des jeux Vext (version installée < version publiée) ---------------------------------
let vextUpdateTimer: number | undefined
let lastFocusCheck = 0
const isVextGame = (g: any) => g?.platform !== 'steam' && g?.platform !== 'epic' && !g?.app_id && !g?.app_name
const refreshVextUpdates = () => checkAllVextUpdates(
  (gameStore.myGames || []).filter((g: any) => g.installed && isVextGame(g)).map((g: any) => g.folder_name)
)
const onWindowFocus = () => {
  if (Date.now() - lastFocusCheck < 60 * 1000) return
  lastFocusCheck = Date.now()
  void refreshVextUpdates()
}
onUnmounted(() => {
  if (vextUpdateTimer) window.clearInterval(vextUpdateTimer)
  window.removeEventListener('focus', onWindowFocus)
  for (const id of pendingTimeouts.splice(0)) {
    window.clearTimeout(id)
  }
})
const vextUpdateFor = (game: any) => isVextGame(game) && game.installed && hasVextUpdate(game.folder_name)

/** Met à jour un jeu Vext : télécharge la nouvelle version et remplace l'ancienne (sur son disque). */
const updateVextGame = async (game: any) => {
  const folder = game.folder_name
  const info = vextUpdates[folder] || await checkVextUpdate(folder)
  if (!info) return
  downloadStore.enqueue({
    id: String(game._id || folder),
    name: game.game_name || game.name || folder,
    platform: 'vext',
    folderName: folder,
    installPath: info.installPath,
    downloadUrl: info.downloadUrl,
    version: info.latest
  })
}

const installStatusText = ref('')

/** Disque d'installation : le seul configuré, sinon choix parmi les disques de bibliothèque (comme Steam). */
const chooseLibrary = async (): Promise<string | null> => {
  const libs = getLibraries()
  if (libs.length === 1) return libs[0] ?? null
  const picked = libs.length > 1
    ? await pathSelector.value?.show(libs, getDefaultLibrary())
    : await pathSelector.value?.show()
  if (picked && libs.length === 0) addLibrary(picked, true)
  return picked || null
}

const installSteamGame = async (game: any) => {
  if (!game?.app_id) return
  const key = String(game._id || game.folder_name)
  const name = game.game_name || game.name
  // Mise à jour d'un jeu déjà installé : il reste sur son disque ; nouvelle installation : choix du disque
  const installPath = game.installed ? getDefaultLibrary() : await chooseLibrary()
  if (!game.installed && !installPath) return
  downloadStore.enqueue({
    installPath: installPath || undefined,
    id: key,
    name,
    platform: 'steam',
    appId: String(game.app_id),
    folderName: game.folder_name || key
  })
}

const uninstallSteamGame = async (game: any) => {
  if (!game?.app_id || installingGameId.value) return
  const name = game.game_name || game.name
  if (!await alertStore.showConfirm({
    title: 'Désinstaller',
    message: `Désinstaller ${name} ? Steam sera relancé un instant en arrière-plan.`,
    type: 'warning',
    confirmText: 'Désinstaller',
    cancelText: 'Annuler'
  })) return
  const key = String(game._id || game.folder_name)
  installingGameId.value = key
  installProgress.value = { progress: 100, speed: '', downloaded: '', total: '', eta: '', type: 'download' }
  installStatusText.value = 'Désinstallation…'
  try {
    await tauriAPI.uninstallSteamGame(game.app_id)
    await gameStore.scanSteamGames(true)
    new Notification('VEXT', { body: `🗑️ ${name} désinstallé` })
  } catch (error: any) {
    alertStore.showAlert({
      title: 'Erreur Désinstallation',
      message: `Erreur: ${error.message || error}`,
      type: 'error'
    })
  } finally {
    installingGameId.value = null
  }
}

// Déplacer un jeu Steam installé vers un autre disque (ex. disque plein pour une mise à jour)
const moveSteamGame = async (game: any) => {
  if (!game?.app_id || installingGameId.value) return
  const name = game.game_name || game.name
  const target = await pathSelector.value?.show()
  if (!target) return
  if (!await alertStore.showConfirm({
    title: 'Déplacer le jeu',
    message: `Déplacer ${name} vers ${target} ? Steam sera fermé pendant la copie, puis relancé en arrière-plan.`,
    type: 'warning',
    confirmText: 'Déplacer',
    cancelText: 'Annuler'
  })) return
  const key = String(game._id || game.folder_name)
  installingGameId.value = key
  installProgress.value = { progress: 0, speed: '', downloaded: '', total: '', eta: '', type: 'download' }
  installStatusText.value = 'Préparation…'
  try {
    await tauriAPI.moveSteamGame(String(game.app_id), target)
    addLibrary(target)
    await gameStore.scanSteamGames(true)
    new Notification('VEXT', { body: `📦 ${name} déplacé vers ${target}` })
  } catch (error: any) {
    alertStore.showAlert({
      title: 'Déplacement impossible',
      message: typeof error === 'string' ? error : (error?.message || 'Erreur pendant le déplacement'),
      type: 'error'
    })
  } finally {
    installingGameId.value = null
  }
}

tauriAPI.onSteamMoveProgress((p) => {
  if (!installingGameId.value) return
  installProgress.value = {
    ...installProgress.value,
    progress: p.progress,
    downloaded: p.total ? fmtGb(p.copied) : '',
    total: p.total ? fmtGb(p.total) : ''
  }
  installStatusText.value = p.status
})
const fmtGb = (n: number) => `${(n / 1073741824).toFixed(1)} Go`

const installEpicGame = async (game: any) => {
  if (!game?.app_name) return
  try {
    await tauriAPI.installEpicGame(game.app_name)
    alertStore.showAlert({
      title: 'Installation Epic Games',
      message: `Téléchargement lancé dans Epic Games pour ${game.game_name || game.name} !`,
      type: 'info'
    })
    scheduleTimeout(() => {
      gameStore.scanEpicGames()
    }, 4000)
  } catch (error: any) {
    alertStore.showAlert({
      title: 'Erreur Installation',
      message: `Erreur: ${error.message || error}`,
      type: 'error'
    })
  }
}

const uninstallEpicGame = async (game: any) => {
  if (!game?.app_name) return
  try {
    await tauriAPI.uninstallEpicGame(game.app_name)
    alertStore.showAlert({
      title: 'Désinstallation Epic Games',
      message: `Demande de désinstallation envoyée à Epic Games pour ${game.game_name || game.name}.`,
      type: 'info'
    })
    scheduleTimeout(() => {
      gameStore.scanEpicGames()
    }, 4000)
  } catch (error: any) {
    alertStore.showAlert({
      title: 'Erreur Désinstallation',
      message: `Erreur: ${error.message || error}`,
      type: 'error'
    })
  }
}

const uninstallVextGame = async (game: any) => {
  if (!(window as any).__TAURI__ && !(window as any).__TAURI_INTERNALS__) return
  const installPath = localStorage.getItem('vextInstallPath') || localStorage.getItem('etherInstallPath')
  if (!installPath) return

  const name = game.game_name || game.name || game.folder_name
  if (!await alertStore.showConfirm({
    title: 'Désinstaller',
    message: `Désinstaller ${name} ?`,
    type: 'warning',
    confirmText: 'Désinstaller',
    cancelText: 'Annuler'
  })) return

  const gameId = String(game._id || game.folder_name)
  const folderName = game.folder_name || gameId
  installingGameId.value = gameId
  installProgress.value = { progress: 100, speed: '', downloaded: '', total: '', eta: '', type: 'download' }
  installStatusText.value = 'Désinstallation…'
  try {
    await tauriAPI.uninstallGame(installPath, folderName)
    game.installed = false
    game.status = 'owned'
    try {
      await axios.post('/installation/status', {
        gameId: gameId,
        status: 'uninstalled'
      })
    } catch { /* non bloquant */ }
    await gameStore.fetchMyGames()
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification('VEXT', { body: `🗑️ ${name} désinstallé` })
    }
  } catch (error: any) {
    alertStore.showAlert({
      title: 'Erreur Désinstallation',
      message: typeof error === 'string' ? error : (error?.message || 'Erreur lors de la désinstallation'),
      type: 'error'
    })
  } finally {
    installingGameId.value = null
  }
}

const launchGame = async (gameOrFolder: any) => {
  const game = typeof gameOrFolder === 'object' 
    ? gameOrFolder 
    : (gameStore.allUnifiedGames || []).find((g: any) => g.folder_name === gameOrFolder || g._id === gameOrFolder || g.app_id === gameOrFolder || g.app_name === gameOrFolder)

  // A launch already on its way counts as a running game until it is detected
  const pending = launchState.value
  if (pending?.status === 'launching' && !pending.utility && !game?.is_utility) {
    alertStore.showAlert({
      title: 'Lancement en cours',
      message: 'Un jeu est déjà en train de se lancer.',
      type: 'warning'
    })
    return
  }
  if (!await ensureCanLaunch(game ?? { folder_name: gameOrFolder })) return

  if (game?.platform === 'steam' || game?.app_id) {
    try {
      const key = String(game._id || game.folder_name)
      launchState.value = { key, status: 'launching', utility: !!game.is_utility }
      await tauriAPI.launchSteamGame(game.app_id)
      // Steam indique le jeu en cours dans son registre : on attend qu'il apparaisse (45 s max)
      for (let i = 0; i < 45 && launchState.value?.key === key && !isGameRunning(game); i++) {
        await new Promise(r => setTimeout(r, 1000))
        await presenceTracker.refresh()
      }
      if (launchState.value?.key === key) {
        if (isGameRunning(game)) {
          launchState.value = null
        } else {
          launchState.value = { key, status: 'failed' }
          setTimeout(() => { if (launchState.value?.key === key) launchState.value = null }, 4000)
        }
      }
    } catch {
      const key = String(game._id || game.folder_name)
      launchState.value = { key, status: 'failed' }
      setTimeout(() => { if (launchState.value?.key === key) launchState.value = null }, 4000)
    }
    return
  }

  if (game?.platform === 'epic' || game?.app_name) {
    try {
      await tauriAPI.launchEpicGame(game.app_name)
      alertStore.showAlert({
        title: 'Epic Games',
        message: `Lancement de ${game.game_name}...`,
        type: 'info'
      })
    } catch (error: any) {
      alertStore.showAlert({
        title: 'Launch Error',
        message: `Erreur lors du lancement Epic Games: ${error.message || error}`,
        type: 'error'
      })
    }
    return
  }

  if (!(window as any).__TAURI__ && !(window as any).__TAURI_INTERNALS__) return

  try {
    const installPath = localStorage.getItem('vextInstallPath') || localStorage.getItem('etherInstallPath')
    if (!installPath) {
      alertStore.showAlert({
        title: 'Configuration Error',
        message: 'Install path not configured.',
        type: 'warning'
      })
      return
    }

    const folderName = typeof gameOrFolder === 'string' ? gameOrFolder : gameOrFolder?.folder_name
    const token = await requestGameToken()
    const plainUser = userStore.user ? JSON.parse(JSON.stringify(userStore.user)) : null;
    
    const userData = { user: plainUser, token: token }
    await statsService.startSession(folderName);
    await tauriAPI.launchGame(installPath, folderName, userData)
  } catch (error: any) {
    alertStore.showAlert({
      title: 'Launch Error',
      message: typeof error === 'string' ? error : (error?.message || 'Launch error'),
      type: 'error'
    })
  }
}

// Social Actions
const toggleAddFriend = () => {
  showAddFriendInput.value = !showAddFriendInput.value
  if (showAddFriendInput.value) {
    showFilterMenu.value = false
    scheduleTimeout(() => document.getElementById('lib-friend-input')?.focus(), 100)
  }
}

const toggleFilterMenu = () => {
  showFilterMenu.value = !showFilterMenu.value
  if (showFilterMenu.value) {
    showAddFriendInput.value = false
  }
}

const setFriendFilter = (filter: 'all' | 'online' | 'in-game') => {
  currentFriendFilter.value = filter
  showFilterMenu.value = false
}

const addFriend = async () => {
  if (!newFriendUsername.value.trim()) return
  
  isAddingFriend.value = true
  try {
    await friendsStore.sendFriendRequest(newFriendUsername.value.trim())
    newFriendUsername.value = ''
    alertStore.showAlert({
      title: 'Success',
      message: 'Request sent!',
      type: 'success'
    })
    showAddFriendInput.value = false
  } catch (error: any) {
    alertStore.showAlert({
      title: 'Error',
      message: error.message || 'Error sending request',
      type: 'error'
    })
  } finally {
    isAddingFriend.value = false
  }
}

const toggleGroupsPanel = () => {
  showGroupsPanel.value = !showGroupsPanel.value
  if (showGroupsPanel.value) {
    showAddFriendInput.value = false
    showFilterMenu.value = false
  }
}

const toggleGroupExpand = (groupId: string) => {
  expandedGroupId.value = expandedGroupId.value === groupId ? null : groupId
}

const handleAddFriendFromGroup = async (username: string) => {
  if (!username || username === userStore.user?.username) return
  try {
    await friendsStore.sendFriendRequest(username)
    alertStore.showAlert({
      title: 'Success',
      message: `Friend request sent to ${username}`,
      type: 'success'
    })
  } catch (error: any) {
    alertStore.showAlert({
      title: 'Error',
      message: error.message || 'Failed to send request',
      type: 'error'
    })
  }
}

const currentUserId = computed(() => String(userStore.user?.id || userStore.user?._id || ''))

const isCurrentUser = (member: any) =>
  String(member.id) === currentUserId.value || member.username === userStore.user?.username

const isFriend = (userId: string) => friendsStore.friends.some((f: any) => String(f.id) === String(userId))

const memberStatus = (member: any): 'online' | 'in-game' | 'offline' =>
  member.status || (member.is_online ? 'online' : 'offline')

const inviteTitle = computed(() =>
  currentGame.value ? `Inviter sur ${currentGame.value.name}` : 'Lance un jeu pour inviter tes amis'
)

const inviteFriendToGame = (friend: any) => {
  const gameName = sendGameInvite(friend)
  if (!gameName) return
  alertStore.showAlert({
    title: 'Invitation envoyée',
    message: `${displayName(friend.username)} est invité sur ${gameName}.`,
    type: 'success'
  })
}

const inviteAllGroupMembers = async (group: any) => {
  const game = currentGame.value
  if (!group?.id || !game) return
  const targets = (group.members || []).filter((m: any) => !isCurrentUser(m))
  try {
    await groupStore.selectGroup(group.id)
    groupStore.sendMessage(buildGameInviteMessage(game.name))
    alertStore.showAlert({
      title: 'Invitation envoyée',
      message: `Invitation sur ${game.name} envoyée au groupe ${group.name} (${targets.length} membre(s) notifié(s)).`,
      type: 'success'
    })
  } catch (error: any) {
    alertStore.showAlert({
      title: 'Erreur',
      message: error?.message || "Impossible d'envoyer l'invitation",
      type: 'error'
    })
  }
}

// --- Menu clic droit d'un jeu : actions secondaires (déplacer, désinstaller…) hors des cartes -------------
const router = useRouter()
const contextMenu = useContextMenuStore()

/** Tooltip of the play buttons: the store the game starts from, or the game to close first. */
const playTitle = (game: any) => {
  const blocker = findLaunchBlocker(game)
  if (blocker) return `${blocker.name} est en cours`
  if (game.platform === 'steam') return 'Jouer sur Steam'
  return game.platform === 'epic' ? 'Jouer sur Epic Games' : 'Jouer'
}

const openGameMenu = (event: MouseEvent, game: any) => {
  const key = String(game._id || game.folder_name)
  const running = isGameRunning(game)
  const busy = running || !!installingGameId.value || downloadStore.isInstalling(key) || downloadStore.isQueued(key)
  const isSteam = game.platform === 'steam' || (!!game.app_id && game.platform !== 'epic')
  const isEpic = game.platform === 'epic'
  const items: ContextMenuItem[] = []

  if (game.installed) {
    if (running) {
      items.push({ label: 'En cours', icon: 'fas fa-gamepad', disabled: true, action: () => {} })
    } else if (isSteam && game.update_available) {
      items.push({ label: 'Mettre à jour', icon: 'fas fa-sync-alt', disabled: busy, action: () => installSteamGame(game) })
    } else if (vextUpdateFor(game)) {
      const u = vextUpdates[game.folder_name]!
      items.push({ label: `Mettre à jour (v${u.installed} → v${u.latest})`, icon: 'fas fa-sync-alt', disabled: busy, action: () => updateVextGame(game) })
      items.push({ label: 'Jouer sans mettre à jour', icon: 'fas fa-play', action: () => launchGame(game) })
    } else {
      items.push({ label: 'Jouer', icon: 'fas fa-play', action: () => launchGame(game) })
    }
  } else {
    items.push({
      label: 'Installer', icon: 'fas fa-download', disabled: busy,
      action: () => (isSteam ? installSteamGame(game) : isEpic ? installEpicGame(game) : installGame(game))
    })
  }

  items.push({ separator: true })
  if (isSteam && game.app_id) {
    items.push({ label: 'Page du magasin Steam', icon: 'fab fa-steam', action: () => { void tauriAPI.openExternalUrl(`https://store.steampowered.com/app/${game.app_id}/`) } })
  } else if (!isEpic && game._id) {
    items.push({ label: 'Voir la fiche du jeu', icon: 'fas fa-info-circle', action: () => { void router.push({ name: 'game-details', params: { id: game._id } }) } })
  }

  if (game.installed) {
    items.push({ separator: true })
    if (isSteam) {
      items.push({ label: 'Déplacer vers un autre disque', icon: 'fas fa-exchange-alt', disabled: busy, action: () => moveSteamGame(game) })
      items.push({ label: 'Désinstaller', icon: 'fas fa-trash-alt', danger: true, disabled: busy, action: () => uninstallSteamGame(game) })
    } else if (isEpic) {
      items.push({ label: 'Désinstaller', icon: 'fas fa-trash-alt', danger: true, disabled: running, action: () => uninstallEpicGame(game) })
    } else {
      items.push({ label: 'Désinstaller', icon: 'fas fa-trash-alt', danger: true, disabled: busy, action: () => uninstallVextGame(game) })
    }
  }
  contextMenu.open(event, items)
}
</script>

<template>
  <div class="library-layout">
    <!-- Main Content -->
    <div class="main-content">
        
        <!-- Header -->
        <div class="library-header">
            <div class="search-bar">
                <i class="fas fa-search"></i>
                <input v-model="searchQuery" placeholder="Rechercher un jeu...">
            </div>
            <div class="filters">
                <button :class="{ active: showAllGames }" @click="showAllGames = !showAllGames" title="Afficher tous les jeux dans une seule liste">
                    <i class="fas fa-th"></i> Tous les jeux ({{ gameStore.allUnifiedGames.length }})
                </button>
                <button class="btn-icon" @click="showAddGameModal = true" title="Activer une clé"><i class="fas fa-key"></i></button>
            </div>
        </div>

        <div ref="scrollAreaRef" class="scroll-area">
            
            <!-- Recently Played -->
            <section v-if="recentlyPlayed.length > 0" class="section">
                <h3><i class="fas fa-clock"></i> Joués récemment</h3>
                <div class="recent-row">
                    <div v-for="game in recentlyPlayed" :key="game._id || game.app_id" class="recent-card" @contextmenu="openGameMenu($event, game)">
                        <div class="recent-bg" :style="gameCoverSrc(game) ? { backgroundImage: `url(${gameCoverSrc(game)})` } : {}"></div>
                        <div class="recent-content">
                            <FadeImage :src="gameCoverSrc(game)" :alt="game.game_name" class="recent-logo" @error="(e: Event) => onImageError(e, game)" />
                            <div class="recent-info">
                                <h4>{{ game.game_name }}</h4>
                                <span v-if="isGameRunning(game)" class="status-text is-running">
                                    <i class="fas fa-gamepad"></i> En cours
                                </span>
                                <span v-else class="status-text">
                                    <i v-if="game.platform === 'steam'" class="fab fa-steam"></i>
                                    {{ game.platform === 'steam' ? 'Steam' : 'Prêt à jouer' }}
                                </span>
                            </div>
                            <button v-if="!isGameRunning(game)" @click="launchGame(game)" class="btn-play-sm" :class="{ 'is-blocked': findLaunchBlocker(game) }" :title="playTitle(game)">
                                <i class="fas fa-play"></i>
                            </button>
                        </div>
                    </div>
                </div>
            </section>

            <!-- Featured / Favorites -->
            <section v-if="featuredLibrary.length > 0" class="section">
                <h3><i class="fas fa-star"></i> Favoris</h3>
                <div class="featured-row">
                    <div v-for="game in featuredLibrary" :key="game._id || game.app_id" class="feat-card" @contextmenu="openGameMenu($event, game)">
                        <FadeImage :src="gameCoverSrc(game)" :alt="game.game_name" @error="(e: Event) => onImageError(e, game)" />
                        <div class="feat-overlay">
                            <h4>{{ game.game_name }}</h4>
                            <button v-if="isGameRunning(game)" class="btn-action is-running" disabled>EN COURS</button>
                            <button v-else-if="game.installed" @click="launchGame(game)" class="btn-action" :class="{ 'is-blocked': findLaunchBlocker(game) }" :title="playTitle(game)">JOUER</button>
                            <button v-else @click="installGame(game)" class="btn-action install-icon" title="Installer">
                                <i class="fas fa-download"></i>
                            </button>
                        </div>
                    </div>
                </div>
            </section>

            <!-- Games Grid : Installed / Not Installed (ou All Games) -->
            <section v-for="section in gridSections" :key="section.key" class="section">
                <h3><i class="fas" :class="section.icon"></i> {{ section.title }} ({{ section.games.length }})</h3>
                <div class="games-grid">
                    <div v-for="game in section.games" :key="game._id || game.app_id" class="grid-card" @contextmenu="openGameMenu($event, game)">
                        <div class="card-poster">
                            <FadeImage :src="gameCoverSrc(game)" :alt="game.game_name" loading="lazy" @load="onImageLoad" @error="(e: Event) => onImageError(e, game)" />
                            <div
                              class="poster-overlay"
                              :class="{ active: downloadStore.isInstalling(String(game._id || game.folder_name)) || downloadStore.isQueued(String(game._id || game.folder_name)) || installingGameId === String(game._id || game.folder_name) || launchState?.key === String(game._id || game.folder_name) || isGameRunning(game) }"
                            >
                                <div v-if="downloadStore.isInstalling(String(game._id || game.folder_name)) && downloadStore.active" data-active-download-card class="install-status">
                                    <div class="install-bar"><div class="install-bar-fill" :style="{ width: downloadStore.active.progress + '%' }"></div></div>
                                    <span>{{ downloadStore.active.progress }}%<template v-if="downloadStore.active.total"> · {{ downloadStore.active.downloaded }} / {{ downloadStore.active.total }}</template></span>
                                    <small>{{ downloadStore.active.statusText }}</small>
                                </div>
                                <div v-else-if="downloadStore.isQueued(String(game._id || game.folder_name))" class="install-status">
                                    <span>En file (#{{ downloadStore.queuePosition(String(game._id || game.folder_name)) }})</span>
                                    <button @click.stop="downloadStore.removeFromQueue(String(game._id || game.folder_name))" class="queue-cancel-btn">Retirer</button>
                                </div>
                                <div v-else-if="installingGameId === String(game._id || game.folder_name)" class="install-status">
                                    <div class="install-bar"><div class="install-bar-fill" :style="{ width: installProgress.progress + '%' }"></div></div>
                                    <span>{{ installProgress.progress }}%<template v-if="installProgress.total"> · {{ installProgress.downloaded }} / {{ installProgress.total }}</template></span>
                                    <small v-if="game.platform === 'steam'">{{ installStatusText }}</small>
                                    <small v-else>{{ installProgress.type === 'extract' ? 'Extraction…' : (installProgress.speed || 'Téléchargement…') }}</small>
                                </div>
                                <div v-else-if="isGameRunning(game)" class="install-status launch-status running">
                                    <i class="fas fa-gamepad"></i>
                                    <span>En cours</span>
                                </div>
                                <div v-else-if="launchState && launchState.key === String(game._id || game.folder_name)" class="install-status launch-status" :class="launchState.status">
                                    <i v-if="launchState.status === 'launching'" class="fas fa-circle-notch fa-spin"></i>
                                    <i v-else class="fas fa-exclamation-circle"></i>
                                    <span>{{ launchState.status === 'launching' ? 'Lancement…' : 'Échec du lancement' }}</span>
                                </div>
                                <template v-else-if="game.installed">
                                    <!-- Mise à jour requise : le bouton Mettre à jour remplace Play (on ne peut pas jouer sans la faire) -->
                                    <button v-if="game.platform === 'steam' && game.update_available" @click.stop="installSteamGame(game)" class="btn-grid-play btn-grid-update" title="Mettre à jour"><i class="fas fa-sync-alt"></i></button>
                                    <button v-else-if="vextUpdateFor(game)" @click.stop="updateVextGame(game)" class="btn-grid-play btn-grid-update" :title="`Mettre à jour : v${vextUpdates[game.folder_name]?.installed} → v${vextUpdates[game.folder_name]?.latest}`"><i class="fas fa-sync-alt"></i></button>
                                    <button v-else @click="launchGame(game)" class="btn-grid-play" :class="{ 'is-blocked': findLaunchBlocker(game) }" :title="playTitle(game)"><i class="fas fa-play"></i></button>
                                </template>
                                <template v-else>
                                    <button v-if="game.platform === 'steam'" @click="installSteamGame(game)" class="btn-grid-install" title="Installer via Steam"><i class="fas fa-download"></i></button>
                                    <button v-else-if="game.platform === 'epic'" @click="installEpicGame(game)" class="btn-grid-install" title="Installer via Epic Games"><i class="fas fa-download"></i></button>
                                    <button v-else @click="installGame(game)" class="btn-grid-install" title="Installer"><i class="fas fa-download"></i></button>
                                </template>
                            </div>
                        </div>
                        <div class="card-details">
                            <h4 :title="game.game_name">{{ game.game_name }}</h4>
                            <div class="card-badges">
                                <span v-if="game.platform === 'steam'" class="badge-steam"><i class="fab fa-steam"></i> STEAM</span>
                                <span v-else-if="game.platform === 'epic'" class="badge-epic"><i class="fas fa-bolt"></i> EPIC</span>
                                <span v-if="game.installed" class="badge-installed">INSTALLÉ</span>
                                <span v-else class="badge-not-installed">NON INSTALLÉ</span>
                                <span v-if="game.update_available || vextUpdateFor(game)" class="badge-update" :title="vextUpdateFor(game) ? `v${vextUpdates[game.folder_name]?.latest} disponible` : ''"><i class="fas fa-arrow-up"></i> MAJ</span>
                                <span v-if="game.genre && game.genre !== 'Steam Game' && game.genre !== 'Epic Game'" class="badge-genre">{{ game.genre }}</span>
                            </div>
                        </div>
                    </div>
                </div>
            </section>
        </div>
    </div>

    <!-- Right Sidebar: Friends -->
    <div class="friends-sidebar">
        <div class="sidebar-header">
            <h3>Social</h3>
            <div class="sidebar-actions">
                <button 
                  class="icon-btn" 
                  :class="{ active: showGroupsPanel }"
                  @click="toggleGroupsPanel" 
                  title="Groupes"
                >
                  <i class="fas fa-users"></i>
                </button>
                <button 
                  class="icon-btn" 
                  :class="{ active: showAddFriendInput }"
                  @click="toggleAddFriend" 
                  title="Add Friend"
                >
                  <i class="fas fa-user-plus"></i>
                </button>
                <button 
                  class="icon-btn" 
                  :class="{ active: showFilterMenu }"
                  @click="toggleFilterMenu" 
                  title="Filter"
                >
                  <i class="fas fa-cog"></i>
                </button>
            </div>
        </div>

        <!-- Add Friend Input -->
        <div v-if="showAddFriendInput" class="sidebar-collapsible">
            <div class="add-friend-row">
                <UserAutocomplete
                  id="lib-friend-input"
                  v-model="newFriendUsername"
                  placeholder="Username..."
                  class="sidebar-input-container"
                  @select="addFriend" 
                >
                    <template #prefix-icon>
                        <!-- No icon needed here if styling matches or we adapt css -->
                    </template>
                </UserAutocomplete>
                <button @click="addFriend" :disabled="isAddingFriend" class="sidebar-btn-small">OK</button>
            </div>
        </div>

        <!-- Filter Menu -->
        <div v-if="showFilterMenu" class="sidebar-collapsible">
            <div class="filter-row">
                <button :class="['filter-pill', { active: currentFriendFilter === 'all' }]" @click="setFriendFilter('all')">All</button>
                <button :class="['filter-pill', { active: currentFriendFilter === 'online' }]" @click="setFriendFilter('online')">Online</button>
                <button :class="['filter-pill', { active: currentFriendFilter === 'in-game' }]" @click="setFriendFilter('in-game')">In-Game</button>
            </div>
        </div>

        <!-- Groups Panel -->
        <div v-if="showGroupsPanel" class="sidebar-collapsible groups-panel">
            <div class="groups-panel-header">
                <span>Groupes</span>
                <button @click="showGroupsPanel = false" class="icon-btn-mini"><i class="fas fa-times"></i></button>
            </div>
            <div v-if="groupStore.myGroups.length === 0" class="empty-groups">
                <i class="fas fa-users-slash"></i>
                <span>No groups yet</span>
            </div>
            <div v-else class="groups-compact-list">
                <div
                  v-for="group in groupStore.myGroups.slice(0, 5)"
                  :key="group.id"
                  class="group-compact-item"
                  :class="{ expanded: expandedGroupId === group.id }"
                >
                    <button type="button" class="group-compact-header" @click="toggleGroupExpand(group.id)">
                        <div class="group-compact-icon">
                            <img v-if="group.icon_url" :src="group.icon_url" alt="">
                            <i v-else class="fas fa-users"></i>
                        </div>
                        <div class="group-compact-info">
                            <span class="group-compact-name">{{ group.name }}</span>
                            <span class="group-compact-count">{{ group.members.length }} membre{{ group.members.length > 1 ? 's' : '' }}</span>
                        </div>
                        <i class="fas fa-chevron-down group-compact-chevron"></i>
                    </button>
                    <transition name="expand">
                        <div v-if="expandedGroupId === group.id" class="group-members-list">
                            <div v-for="member in group.members.slice(0, 8)" :key="member.id" class="group-member-mini">
                                <div class="friend-avatar member-mini-avatar">
                                    <img :src="avatarSrc(member.profile_pic)" :alt="member.username" @error="onAvatarError">
                                    <div class="status-dot" :class="memberStatus(member)"></div>
                                </div>
                                <span class="member-mini-name">
                                    <UsernameLabel :username="member.username || ('User ' + member.id.slice(0, 6))" />
                                </span>
                                <button
                                    v-if="!isCurrentUser(member) && !isFriend(member.id)"
                                    type="button"
                                    class="btn-icon-mini"
                                    title="Ajouter en ami"
                                    @click="handleAddFriendFromGroup(member.username || ('user' + member.id.slice(0, 6)))"
                                >
                                    <i class="fas fa-user-plus"></i>
                                </button>
                            </div>
                            <div v-if="group.members.length > 8" class="more-members">
                                +{{ group.members.length - 8 }} autres
                            </div>
                            <button
                              type="button"
                              class="btn-invite-all"
                              :disabled="!canInviteToGame"
                              :title="inviteTitle"
                              @click="inviteAllGroupMembers(group)"
                            >
                                <i class="fas fa-gamepad"></i> Inviter le groupe
                            </button>
                        </div>
                    </transition>
                </div>
            </div>
        </div>

        <div class="search-friends">
            <i class="fas fa-search"></i>
            <input v-model="friendSearchQuery" placeholder="Search friends...">
        </div>

        <div class="friends-list">
            <div v-if="showFriendsSpinner" class="loading-friends">
                <i class="fas fa-circle-notch fa-spin"></i>
            </div>
            
            <template v-else>
                <div v-for="friend in filteredFriends" :key="friend.id" class="friend-item" style="cursor: pointer" @click="selectedFriendProfile = friend">
                    <div class="friend-avatar">
                        <img :src="avatarSrc(friend.profile_pic)" :alt="friend.username" @error="onAvatarError">
                        <div class="status-dot" :class="friend.status"></div>
                    </div>
                    <div class="friend-info">
                        <div class="friend-name"><UsernameLabel :username="friend.username" /></div>
                        <div class="friend-status">{{ friend.currentGame ? `En jeu : ${friend.currentGame}` : friend.status }}</div>
                    </div>
                    <div class="friend-actions">
                        <button type="button" class="btn-icon-mini" title="Message" @click.stop="chatStore.openChat(friend)">
                            <i class="fas fa-comment"></i>
                        </button>
                        <button
                          type="button"
                          class="btn-icon-mini"
                          :title="inviteTitle"
                          :disabled="!canInviteToGame"
                          @click.stop="inviteFriendToGame(friend)"
                        >
                            <i class="fas fa-gamepad"></i>
                        </button>
                    </div>
                </div>
                
                <div v-if="friendsStore.loaded && friendsStore.friends.length === 0" class="empty-friends">
                    No friends online
                </div>
            </template>
        </div>
    </div>

    <!-- Modals -->
    <FriendProfileModal :friend="selectedFriendProfile" @close="selectedFriendProfile = null" />
    <div v-if="showAddGameModal" class="modal-overlay" @click.self="showAddGameModal = false">
      <div class="modal-glass">
        <button type="button" class="modal-close-btn" aria-label="Fermer" @click="showAddGameModal = false">&times;</button>
        <h3>Redeem Game Key</h3>
        <select v-model="redeemPlatform" class="glass-input">
          <option value="auto">Plateforme : Auto ({{ resolvedRedeemPlatform.toUpperCase() }})</option>
          <option value="vext">VEXT</option>
          <option value="steam">Steam</option>
          <option value="epic">Epic Games</option>
          <option value="ea">EA App</option>
        </select>
        <input v-model="newGameKey" placeholder="XXXX-XXXX-XXXX ou XXXXX-XXXXX-XXXXX" class="glass-input">
        <input v-if="resolvedRedeemPlatform === 'vext'" v-model="newGameName" placeholder="Game Name (Optional)" class="glass-input">
        <button @click="handleAddGame" class="btn-neon full-width">
          {{ resolvedRedeemPlatform === 'vext' ? 'Redeem' : `Activer sur ${resolvedRedeemPlatform.toUpperCase()}` }}
        </button>
      </div>
    </div>

    <InstallPathSelector ref="pathSelector" />
  </div>
</template>

<style scoped>
.library-layout {
    display: grid;
    grid-template-columns: 1fr 300px;
    height: 100%;
    background: transparent;
    color: var(--text-primary);
    overflow: hidden;
}

/* Main Content */
.main-content {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    position: relative;
}

.library-header {
    padding: 20px 30px;
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    justify-content: space-between;
    align-items: center;
    background: var(--glass-bg);
    backdrop-filter: blur(10px);
    border-bottom: 1px solid rgba(255,255,255,0.05);
    z-index: 10;
}

.search-bar {
    position: relative;
    width: 280px;
    max-width: 100%;
}
.search-bar input {
    width: 100%;
    padding: 10px 10px 10px 35px;
    background: var(--glass-bg);
    border: 1px solid var(--glass-border);
    border-radius: 8px;
    color: var(--text-primary);
}
.search-bar i {
    position: absolute; left: 12px; top: 50%; transform: translateY(-50%);
    color: #b0b9c3;
}

.filters { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.filters button {
    background: transparent;
    border: 1px solid var(--glass-border);
    color: var(--text-secondary);
    padding: 8px 16px;
    border-radius: 6px;
    cursor: pointer;
    transition: all 0.2s;
    display: inline-flex;
    align-items: center;
    gap: 6px;
}
.filters button:hover, .filters button.active {
    background: rgba(255, 126, 179, 0.1);
    border-color: var(--accent-primary);
    color: var(--accent-primary);
}
.filters button.btn-steam-tab:hover,
.filters button.btn-steam-tab.active {
    background: rgba(102, 192, 244, 0.12) !important;
    border-color: #66c0f4 !important;
    color: #66c0f4 !important;
}
.filters button.btn-epic-tab:hover,
.filters button.btn-epic-tab.active {
    background: rgba(255, 255, 255, 0.12) !important;
    border-color: #f5f5f5 !important;
    color: #ffffff !important;
}

.scroll-area {
    flex: 1;
    overflow-y: auto;
    padding: 30px;
}
.scroll-area::-webkit-scrollbar { width: 8px; height: 8px; }
.scroll-area::-webkit-scrollbar-track { background: rgba(255, 255, 255, 0.04); border-radius: 999px; }
.scroll-area::-webkit-scrollbar-thumb {
    background: linear-gradient(180deg, rgba(255, 126, 179, 0.45), rgba(180, 76, 255, 0.45));
    border-radius: 999px;
}
.scroll-area::-webkit-scrollbar-thumb:hover {
    background: linear-gradient(180deg, rgba(255, 126, 179, 0.75), rgba(180, 76, 255, 0.75));
}

.section { margin-bottom: 40px; }
.section h3 {
    font-size: 1.1rem; color: var(--text-secondary); margin-bottom: 20px;
    display: flex; align-items: center; gap: 10px;
}

/* Recently Played */
.recent-row {
    display: flex; gap: 20px; overflow-x: auto; padding-bottom: 12px;
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 126, 179, 0.55) rgba(255, 255, 255, 0.06);
}
.recent-row::-webkit-scrollbar { height: 8px; }
.recent-row::-webkit-scrollbar-track {
    background: rgba(255, 255, 255, 0.06);
    border-radius: 999px;
}
.recent-row::-webkit-scrollbar-thumb {
    background: linear-gradient(90deg, rgba(255, 126, 179, 0.55), rgba(180, 76, 255, 0.55));
    border-radius: 999px;
}
.recent-row::-webkit-scrollbar-thumb:hover {
    background: linear-gradient(90deg, rgba(255, 126, 179, 0.85), rgba(180, 76, 255, 0.85));
}
.recent-card {
    min-width: 300px; height: 160px;
    border-radius: 12px;
    position: relative;
    overflow: hidden;
    border: 1px solid rgba(255,255,255,0.1);
    transition: transform 0.2s;
}
.recent-card:hover { transform: translateY(-4px); border-color: #ff7eb3; }

.recent-bg {
    position: absolute; top: 0; left: 0; width: 100%; height: 100%;
    background-size: cover; background-position: center;
    filter: brightness(0.4);
}
.recent-content {
    position: relative; z-index: 2;
    height: 100%; padding: 20px;
    display: flex; align-items: center; gap: 15px;
}
.recent-logo { width: 60px; height: 60px; border-radius: 8px; object-fit: cover; }
.recent-info { flex: 1; }
.recent-info h4 { margin: 0; font-size: 1.1rem; }
.status-text { font-size: 0.8rem; color: #7afcff; }
.status-text.is-running { color: #7ddc83; font-weight: 600; }
.btn-action.is-running { background: #7ddc83; color: #120c18; cursor: default; }
.btn-play-sm.is-blocked, .btn-action.is-blocked, .btn-grid-play.is-blocked { opacity: 0.45; }
.btn-play-sm {
    width: 40px; height: 40px; border-radius: 50%;
    background: #ff7eb3; border: none; color: white;
    cursor: pointer; display: flex; align-items: center; justify-content: center;
    box-shadow: 0 0 10px rgba(255, 126, 179, 0.4);
}

/* Featured Row */
.featured-row { display: flex; gap: 15px; }
.feat-card {
    width: 180px; height: 240px;
    border-radius: 12px; overflow: hidden;
    position: relative;
    border: 1px solid rgba(255,255,255,0.1);
}
.feat-card img { width: 100%; height: 100%; object-fit: cover; }
.feat-overlay {
    position: absolute; bottom: 0; left: 0; width: 100%;
    padding: 15px;
    background: linear-gradient(to top, rgba(0,0,0,0.9), transparent);
    transform: translateY(100%); transition: transform 0.3s;
    display: flex; flex-direction: column; gap: 8px;
}
.feat-card:hover .feat-overlay { transform: translateY(0); }
.btn-action {
    background: #ff7eb3; border: none; color: white;
    padding: 6px; border-radius: 4px; cursor: pointer; font-weight: 700;
}
.btn-action.install { background: #7afcff; color: #120c18; }
.btn-action.install-icon { 
    background: #7afcff; color: #120c18; 
    width: 32px; height: 32px; 
    display: flex; align-items: center; justify-content: center;
    border-radius: 50%;
    padding: 0;
}

/* Grid */
.games-grid {
    display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 20px;
}
.grid-card {
    background: var(--glass-bg);
    border-radius: 12px; padding: 10px;
    border: 1px solid var(--glass-border);
    transition: all 0.2s;
    min-width: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
}
.grid-card:hover { background: rgba(255,255,255,0.08); transform: translateY(-4px); }

.card-poster {
    width: 100%;
    aspect-ratio: 2 / 3;
    border-radius: 8px;
    overflow: hidden;
    position: relative;
    margin-bottom: 10px;
    background: rgba(0, 0, 0, 0.4);
    display: flex;
    align-items: center;
    justify-content: center;
}
.card-poster img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center;
    transition: transform 0.25s ease;
}
.card-poster { overflow: hidden; }
.card-poster::before {
    content: '';
    position: absolute; inset: -20px;
    background-image: var(--poster-bg, none);
    background-size: cover; background-position: center;
    filter: blur(18px) brightness(0.55);
    z-index: 0;
}
.card-poster img { position: relative; z-index: 1; }
.card-poster img.is-landscape {
    object-fit: contain !important;
    image-rendering: auto;
}
.poster-overlay {
    z-index: 2;
    position: absolute; top: 0; left: 0; width: 100%; height: 100%;
    background: rgba(0,0,0,0.65);
    display: flex; align-items: center; justify-content: center;
    gap: 12px;
    opacity: 0; transition: opacity 0.2s;
}
.grid-card:hover .poster-overlay,
.poster-overlay.active { opacity: 1; }
.queue-cancel-btn {
  margin-top: 4px;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid rgba(255,255,255,0.25);
  background: rgba(255,255,255,0.12);
  color: #fff;
  font-size: 0.78rem;
  cursor: pointer;
}

.btn-grid-play, .btn-grid-install {
    width: 48px; height: 48px; border-radius: 50%;
    border: none; font-size: 1.15rem; cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    transition: all 0.2s ease;
}
.btn-grid-play { background: #ff7eb3; color: white; box-shadow: 0 0 15px rgba(255, 126, 179, 0.5); }
.btn-grid-play:hover { transform: scale(1.08); box-shadow: 0 0 20px rgba(255, 126, 179, 0.8); }
.btn-grid-play i, .btn-play-sm i {
    font-size: 1.15rem;
    color: #ffffff;
    display: inline-block;
}
.btn-grid-play i { margin-left: 2px; }
.btn-grid-play.btn-grid-update { background: #f5a623; box-shadow: 0 0 15px rgba(245, 166, 35, 0.55); }
.btn-grid-play.btn-grid-update:hover { box-shadow: 0 0 20px rgba(245, 166, 35, 0.85); }
.btn-grid-play.btn-grid-update i { margin-left: 0; }
.btn-grid-install { background: #7afcff; color: #120c18; box-shadow: 0 0 15px rgba(122, 252, 255, 0.5); }
.btn-grid-install:hover { transform: scale(1.08); box-shadow: 0 0 20px rgba(122, 252, 255, 0.8); }

.btn-grid-uninstall {
    width: 38px; height: 38px; border-radius: 50%;
    border: 1px solid rgba(248, 113, 113, 0.4);
    background: rgba(239, 68, 68, 0.2);
    color: #f87171;
    font-size: 0.95rem;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.2s ease;
}
.btn-grid-uninstall:hover {
    background: rgba(239, 68, 68, 0.85);
    color: white;
    transform: scale(1.1);
    box-shadow: 0 0 12px rgba(239, 68, 68, 0.5);
}

.card-details { min-width: 0; }
.card-details h4 { margin: 0 0 6px 0; font-size: 0.95rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.card-badges { display: flex; flex-wrap: wrap; gap: 5px; font-size: 0.7rem; align-items: center; }
.badge-installed { color: #7afcff; background: rgba(122, 252, 255, 0.1); padding: 2px 6px; border-radius: 4px; }
.badge-not-installed {
    color: #94a3b8;
    background: rgba(148, 163, 184, 0.12);
    border: 1px solid rgba(148, 163, 184, 0.25);
    padding: 2px 6px;
    border-radius: 4px;
}
.badge-genre { color: var(--text-secondary); background: var(--glass-border); padding: 2px 6px; border-radius: 4px; }
.badge-steam {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: #66c0f4;
    background: rgba(27, 40, 56, 0.9);
    border: 1px solid rgba(102, 192, 244, 0.4);
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.5px;
    box-shadow: 0 0 8px rgba(102, 192, 244, 0.15);
}
.badge-epic {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: #ffffff;
    background: rgba(30, 30, 30, 0.95);
    border: 1px solid rgba(255, 255, 255, 0.35);
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.5px;
    box-shadow: 0 0 8px rgba(255, 255, 255, 0.15);
}

/* Sidebar */
.friends-sidebar {
    background: var(--glass-bg);
    border-left: 1px solid var(--glass-border);
    display: flex; flex-direction: column;
}
.sidebar-header {
    padding: 20px; display: flex; justify-content: space-between; align-items: center;
}
.sidebar-actions button {
    background: none; border: none; color: var(--text-secondary); cursor: pointer; margin-left: 10px;
    padding: 5px; border-radius: 4px; transition: all 0.2s;
}
.sidebar-actions button:hover, .sidebar-actions button.active { 
    color: white; background: rgba(255,255,255,0.1);
}

.sidebar-collapsible {
    padding: 10px 20px;
    background: rgba(0,0,0,0.2);
    border-bottom: 1px solid rgba(255,255,255,0.05);
    animation: expand 0.2s ease-out;
}

.add-friend-row { display: flex; gap: 8px; }
.sidebar-input-container {
    flex: 1;
}
/* Deep selector to style the input inside the child component */
:deep(.autocomplete-input) {
    width: 100%;
    background: rgba(255,255,255,0.05);
    border: 1px solid rgba(255,255,255,0.1);
    border-radius: 4px;
    padding: 6px 10px;
    color: white;
    font-size: 0.9rem;
}
:deep(.autocomplete-input):focus {
    border-color: #ff7eb3;
}

.sidebar-btn-small {
    background: var(--glass-border); color: var(--text-primary); border: none; border-radius: 8px;
    padding: 0 12px; font-weight: 600; cursor: pointer; transition: background 0.2s, color 0.2s;
}
.sidebar-btn-small:hover:not(:disabled) { background: #ff7eb3; color: white; }

.filter-row { display: flex; gap: 5px; }
.filter-pill {
    flex: 1; background: transparent; border: 1px solid rgba(255,255,255,0.1);
    color: var(--text-muted); padding: 4px; border-radius: 4px; cursor: pointer; font-size: 0.8rem;
}
.filter-pill:hover { color: var(--text-primary); background: var(--glass-border); }
.filter-pill.active { border-color: #ff7eb3; color: #ff7eb3; background: rgba(255, 126, 179, 0.1); }

.search-friends {
    margin: 0 20px 20px; position: relative;
}
.search-friends input {
    width: 100%; padding: 8px 10px 8px 30px;
    background: var(--glass-bg); border: none; border-radius: 6px; color: var(--text-primary);
}
.search-friends i { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: #555; }

.friends-list { flex: 1; overflow-y: auto; padding: 0 20px 20px; }
.friend-item {
    display: flex; align-items: center; gap: 12px;
    padding: 10px; border-radius: 8px;
    transition: background 0.2s;
    cursor: pointer;
}
.friend-item:hover { background: rgba(255,255,255,0.05); }

.friend-avatar { position: relative; width: 36px; height: 36px; }
.friend-avatar img { width: 100%; height: 100%; border-radius: 50%; object-fit: cover; }
.status-dot {
    position: absolute; bottom: 0; right: 0; width: 10px; height: 10px;
    border-radius: 50%; border: 2px solid #120c18;
}
.status-dot.online { background: #00ff00; }
.status-dot.offline { background: #555; }
.status-dot.in-game { background: #ff7eb3; }

.friend-info { flex: 1; overflow: hidden; }
.friend-name { font-weight: 600; font-size: 0.9rem; min-width: 0; }
.friend-status { font-size: 0.75rem; color: #777; }

.friend-actions { display: flex; gap: 6px; opacity: 0; transition: opacity 0.2s; }
.friend-item:hover .friend-actions,
.friend-item:focus-within .friend-actions { opacity: 1; }

/* Modals */
.modal-overlay {
  position: fixed; top: 0; left: 0; width: 100%; height: 100%;
  background: rgba(0,0,0,0.8); z-index: 100;
  display: flex; align-items: center; justify-content: center;
}
.modal-glass {
  position: relative;
  background: var(--bg-secondary); padding: 30px; border-radius: 16px; width: 400px;
  border: 1px solid var(--glass-border);
}
.modal-close-btn {
  position: absolute;
  top: 12px;
  right: 14px;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-primary);
  font-size: 1.2rem;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background 0.2s, color 0.2s;
}
.modal-close-btn:hover {
  background: rgba(255, 126, 179, 0.22);
  color: #fff;
}
.glass-input {
  width: 100%; padding: 12px; margin-bottom: 15px;
  background: var(--glass-bg); border: 1px solid var(--glass-border); border-radius: 8px; color: var(--text-primary);
}
.btn-neon {
  background: #ff7eb3; color: white; padding: 12px; border: none; border-radius: 8px; width: 100%; font-weight: 700; cursor: pointer;
}

/* Groups Panel */
.groups-panel {
  max-height: 400px;
  overflow-y: auto;
}
.groups-panel::-webkit-scrollbar { width: 4px; }
.groups-panel::-webkit-scrollbar-thumb {
  background: var(--glass-border);
  border-radius: 2px;
}

.groups-panel-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10px;
}
.groups-panel-header span {
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--text-secondary);
}

.btn-icon-mini,
.icon-btn-mini {
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  border-radius: 8px;
  border: none;
  background: var(--glass-border);
  color: var(--text-primary);
  font-size: 0.75rem;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.2s, color 0.2s, opacity 0.2s;
}
.btn-icon-mini:hover:not(:disabled),
.icon-btn-mini:hover {
  background: #ff7eb3;
  color: white;
}
.btn-icon-mini:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.empty-groups {
  text-align: center;
  padding: 24px 12px;
  color: var(--text-muted);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  font-size: 0.85rem;
}
.empty-groups i { font-size: 1.6rem; opacity: 0.4; }

.groups-compact-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.group-compact-item {
  border-radius: 10px;
  overflow: hidden;
  transition: background 0.2s;
}
.group-compact-item:hover,
.group-compact-item.expanded {
  background: rgba(255, 255, 255, 0.05);
}

.group-compact-header {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  background: none;
  border: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.group-compact-icon {
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border-radius: 10px;
  background: var(--glass-border);
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}
.group-compact-icon img { width: 100%; height: 100%; object-fit: cover; }

.group-compact-info {
  flex: 1;
  min-width: 0;
}
.group-compact-name {
  display: block;
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.group-compact-count {
  font-size: 0.75rem;
  color: #777;
}

.group-compact-chevron {
  color: var(--text-secondary);
  font-size: 0.75rem;
  transition: transform 0.2s;
}
.group-compact-item.expanded .group-compact-chevron { transform: rotate(180deg); }

.group-members-list {
  padding: 2px 10px 10px;
}

.group-member-mini {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 4px;
  border-radius: 8px;
}

.friend-avatar.member-mini-avatar {
  width: 28px;
  height: 28px;
  flex-shrink: 0;
}
.member-mini-avatar .status-dot { width: 9px; height: 9px; }

.member-mini-name {
  flex: 1;
  min-width: 0;
  font-size: 0.85rem;
  font-weight: 500;
  color: var(--text-primary);
}

.more-members {
  padding: 4px 4px 0;
  font-size: 0.75rem;
  color: #777;
}

.btn-invite-all {
  width: 100%;
  margin-top: 8px;
  padding: 8px 12px;
  border: none;
  border-radius: 8px;
  background: var(--glass-border);
  color: var(--text-primary);
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  transition: background 0.2s, color 0.2s, opacity 0.2s;
}
.btn-invite-all:hover:not(:disabled) {
  background: #ff7eb3;
  color: white;
}
.btn-invite-all:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

/* Transitions */
@keyframes slideDown {
  from { 
    opacity: 0; 
    transform: translateY(-8px); 
    max-height: 0;
  }
  to { 
    opacity: 1; 
    transform: translateY(0); 
    max-height: 500px;
  }
}
.expand-enter-active { 
  animation: slideDown 0.3s ease-out; 
}
.expand-leave-active { 
  animation: slideDown 0.25s ease-in reverse; 
}

.install-status { display: flex; flex-direction: column; align-items: center; gap: 4px; width: 84%; color: #fff; font-weight: 600; font-size: 0.85rem; line-height: 1.3; text-align: center; }
.install-bar { width: 100%; height: 8px; background: rgba(255,255,255,0.2); border-radius: 4px; overflow: hidden; }
.install-bar-fill { height: 100%; background: linear-gradient(90deg, #ff7eb3, #b44cff); transition: width 120ms linear; }
.launch-status i { font-size: 1.6rem; }
.launch-status.running i { color: #7ddc83; }
.launch-status.failed i { color: #ff6b6b; }

@media (max-width: 960px) {
    .library-layout {
        grid-template-columns: 1fr;
    }
    .library-header {
        padding: 16px 20px;
    }
    .scroll-area {
        padding: 20px;
    }
    .search-bar {
        width: 100%;
    }
}

@media (max-width: 680px) {
    .library-header {
        padding: 12px 14px;
        gap: 10px;
    }
    .scroll-area {
        padding: 14px;
    }
    .filters {
        width: 100%;
        gap: 6px;
    }
    .filters button {
        padding: 6px 10px;
        font-size: 0.82rem;
    }
}
</style>
