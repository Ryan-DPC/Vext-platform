import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import axios from 'axios'
import tauriAPI from '../tauri-adapter'
import { useGameStore } from './gameStore'
import { useAlertStore } from './alertStore'
import { useToastStore } from './toastStore'
import { OneSignalService } from '../services/OneSignal'
import { driveOf, getDefaultLibrary } from '../utils/vextLibraries'
import { checkVextUpdate, vextUpdates } from '../utils/vextGameUpdates'

export type DownloadPlatform = 'vext' | 'steam'

export interface DownloadTask {
  id: string
  name: string
  platform: DownloadPlatform
  folderName?: string
  appId?: string
  installPath?: string
  downloadUrl?: string
  version?: string
  progress: number
  speed: string
  downloaded: string
  total: string
  eta: string
  type: 'download' | 'extract'
  statusText: string
}

export interface DownloadHistoryItem {
  id: string
  name: string
  platform: DownloadPlatform
  status: 'completed' | 'failed' | 'cancelled'
  timestamp: number
  error?: string
  installPath?: string
  folderName?: string
}

export type EnqueueInput = Pick<DownloadTask, 'id' | 'name' | 'platform'> &
  Partial<Pick<DownloadTask, 'folderName' | 'appId' | 'installPath' | 'downloadUrl' | 'version'>>

const fmtMb = (n: number): string =>
  n / 1048576 >= 1024 ? `${(n / 1073741824).toFixed(1)} Go` : `${Math.round(n / 1048576)} Mo`

const HISTORY_KEY = 'vextDownloadHistory'
const loadHistory = (): DownloadHistoryItem[] => {
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

export const useDownloadStore = defineStore('download', () => {
  const active = ref<DownloadTask | null>(null)
  const queue = ref<DownloadTask[]>([])
  const history = ref<DownloadHistoryItem[]>(loadHistory())
  const isPaused = ref(false)
  const activeCardVisible = ref(false)
  let listenersReady = false
  const cancelledIds = new Set<string>()

  const saveHistory = () => {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history.value.slice(0, 20)))
    } catch {
      // ignore storage quota errors
    }
  }

  const pushHistory = (item: DownloadHistoryItem) => {
    history.value.unshift(item)
    if (history.value.length > 20) history.value = history.value.slice(0, 20)
    saveHistory()
  }

  const clearHistory = () => {
    history.value = []
    try { localStorage.removeItem(HISTORY_KEY) } catch {}
  }

  /** True while a download runs or waits in the queue; finished items only live in the history. */
  const hasActivity = computed(() => active.value !== null || queue.value.length > 0)

  /** Progress of the running download, clamped to 0..100 and rounded for display. */
  const activeProgress = computed(() => {
    const value = Number(active.value?.progress) || 0
    return Math.round(Math.min(100, Math.max(0, value)))
  })

  const setActiveCardVisible = (visible: boolean) => {
    activeCardVisible.value = visible
  }

  const isInstalling = (id: string) => active.value?.id === id
  const isQueued = (id: string) => queue.value.some((t) => t.id === id)
  const queuePosition = (id: string) => {
    const idx = queue.value.findIndex((t) => t.id === id)
    return idx >= 0 ? idx + 1 : 0
  }

  const removeFromQueue = (id: string) => {
    queue.value = queue.value.filter((t) => t.id !== id)
  }

  const togglePause = () => {
    isPaused.value = !isPaused.value
    if (active.value) {
      active.value.statusText = isPaused.value
        ? 'En pause'
        : (active.value.type === 'extract' ? 'Extraction…' : (active.value.speed || 'Téléchargement…'))
    }
    if (!isPaused.value && !active.value && queue.value.length > 0) {
      void processNext()
    }
  }

  const cancelActive = () => {
    if (!active.value) return
    const cur = active.value
    cancelledIds.add(cur.id)
    if (cur.platform === 'vext') {
      void tauriAPI.cancelInstall()
    } else if (cur.platform === 'steam' && cur.appId) {
      void tauriAPI.uninstallSteamGame(cur.appId)
    }
    pushHistory({
      id: cur.id,
      name: cur.name,
      platform: cur.platform,
      status: 'cancelled',
      timestamp: Date.now()
    })
    active.value = null
    isPaused.value = false
    activeCardVisible.value = false
    if (queue.value.length > 0) {
      void processNext()
    }
  }

  const initListeners = () => {
    if (listenersReady) return
    listenersReady = true

    tauriAPI.onInstallProgress((data: any) => {
      if (!active.value || active.value.platform !== 'vext') return
      const gid = String(data.gameId ?? data.game_id ?? '')
      if (gid && gid !== active.value.id && gid !== active.value.folderName) return

      active.value.progress = Number(data.progress) || 0
      active.value.speed = data.speed || ''
      active.value.downloaded = data.downloaded || ''
      active.value.total = data.total || ''
      active.value.eta = data.eta || ''
      active.value.type = data.type === 'extract' ? 'extract' : 'download'
      if (!isPaused.value) {
        active.value.statusText = active.value.type === 'extract' ? 'Extraction…' : (active.value.speed || 'Téléchargement…')
      }
    })

    tauriAPI.onInstallComplete(async (data: any) => {
      const gid = String(data.gameId ?? data.game_id ?? '')
      const gname = data.gameName ?? data.game_name ?? active.value?.name ?? 'Game'
      const gameStore = useGameStore()
      const localGame = gameStore.myGames.find((g: any) => String(g._id) === gid || g.folder_name === gid)
      if (localGame) {
        localGame.installed = true
        localGame.status = 'installed'
      }
      try {
        await axios.post('/installation/status', {
          gameId: gid,
          status: 'installed',
          path: data.path
        })
        void OneSignalService.sendDesktopNotification('VEXT', `✅ ${gname} installé avec succès !`, { force: true })
        await gameStore.fetchMyGames()
      } catch (error) {
        console.error('Failed to sync installation status:', error)
      }
    })
  }

  const runVextTask = async (task: DownloadTask) => {
    const gameStore = useGameStore()
    task.statusText = 'Préparation du téléchargement…'
    await new Promise((r) => setTimeout(r, 350))
    await tauriAPI.installGame(
      task.downloadUrl || '',
      task.installPath || '',
      task.folderName || task.id,
      task.id,
      task.name,
      task.version || '',
      {}
    )
    task.statusText = 'Finalisation de l’installation…'
    await new Promise((r) => setTimeout(r, 450))
    // Mise à jour terminée : on oublie l'ancienne info tout de suite, puis on relit la version installée
    // (l'événement « install:complete » peut arriver avant que la nouvelle version soit écrite sur le disque)
    const folder = task.folderName || task.id
    if (task.version) delete vextUpdates[folder]
    await gameStore.fetchMyGames()
    await checkVextUpdate(folder)
  }

  /** Polls (2 s each) without download data before the install of a game Steam does not own yet falls back. */
  const UNLICENSED_STALL_POLLS = 45

  const runSteamTask = async (task: DownloadTask) => {
    const gameStore = useGameStore()
    const toastStore = useToastStore()
    if (!task.appId) return
    const appId = String(task.appId)
    // Free game obtained in Vext: Steam may not have granted its licence yet
    const needsLicence = (gameStore.steamGames || []).some((g: any) => String(g.app_id) === appId && g.vext_claimed)

    task.statusText = 'Préparation de Steam…'
    // Nouveau jeu : dans la bibliothèque Steam du disque choisi dans Vext
    await tauriAPI.installSteamGame(appId, task.name, driveOf(task.installPath || getDefaultLibrary()))
    task.statusText = 'Téléchargement…'

    let missing = 0
    let idle = 0
    let fellBack = false
    for (let i = 0; i < 3600; i++) {
      if (cancelledIds.has(task.id)) return
      await new Promise((r) => setTimeout(r, 2000))
      if (cancelledIds.has(task.id)) return
      const p = await tauriAPI.steamInstallProgress(appId)
      if (p.state === 'installed') break
      // Steam a mis le téléchargement en pause sur une erreur (disque plein…) : on l'affiche au lieu de rester à 0 %
      if (p.state === 'error' && i >= 5 && !(needsLicence && !fellBack)) {
        const hint = /espace disque/i.test(p.message || '') ? ' — libère de la place ou déplace le jeu vers un autre disque (bouton ⇄ sur sa carte).' : ''
        throw new Error(`${task.name} : ${p.message || 'téléchargement interrompu par Steam'}${hint}`)
      }
      missing = p.state === 'missing' ? missing + 1 : 0
      idle = p.state === 'downloading' && p.total > 0 ? 0 : idle + 1
      // Steam refuses to download a game without licence: its own install dialog requests the free licence
      if (needsLicence && !fellBack && (idle > UNLICENSED_STALL_POLLS || p.state === 'error')) {
        fellBack = true
        idle = 0
        missing = 0
        task.statusText = 'Validation de la licence gratuite dans Steam…'
        await tauriAPI.openSteamClient(appId, 'install')
        toastStore.info(`Steam (en arrière-plan) demande de valider la licence gratuite de « ${task.name} » : clique sur « Installer » dans sa petite fenêtre.`)
        continue
      }
      if (missing > 45) throw new Error("Steam n'a pas démarré le téléchargement")
      if (fellBack && idle > 300) throw new Error(`${task.name} : Steam n'a pas validé la licence du jeu`)
      task.statusText = 'Téléchargement…'
      task.progress = p.progress
      task.downloaded = p.total ? fmtMb(p.downloaded) : ''
      task.total = p.total ? fmtMb(p.total) : ''
    }
    await gameStore.scanSteamGames(true)
    void OneSignalService.sendDesktopNotification('VEXT', `✅ ${task.name} installé`, { force: true })
  }

  const processNext = async () => {
    if (isPaused.value || active.value || queue.value.length === 0) return
    const next = queue.value.shift()!
    cancelledIds.delete(next.id)
    active.value = next
    const alertStore = useAlertStore()

    try {
      if (next.platform === 'steam') {
        await runSteamTask(next)
      } else {
        await runVextTask(next)
      }
      if (!cancelledIds.has(next.id)) {
        next.progress = 100
        pushHistory({
          id: next.id,
          name: next.name,
          platform: next.platform,
          status: 'completed',
          timestamp: Date.now(),
          installPath: next.installPath,
          folderName: next.folderName
        })
      }
    } catch (error: any) {
      const msg = typeof error === 'string' ? error : (error?.message || "Erreur lors de l'installation")
      if (!cancelledIds.has(next.id)) {
        pushHistory({
          id: next.id,
          name: next.name,
          platform: next.platform,
          status: 'failed',
          timestamp: Date.now(),
          error: msg
        })
        alertStore.showAlert({
          title: 'Erreur Installation',
          message: msg,
          type: 'error'
        })
      }
    } finally {
      cancelledIds.delete(next.id)
      if (active.value?.id === next.id) {
        active.value = null
        activeCardVisible.value = false
      }
      if (!isPaused.value && queue.value.length > 0) {
        void processNext()
      }
    }
  }

  const enqueue = (input: EnqueueInput, autoStart = true): boolean => {
    if (isInstalling(input.id) || isQueued(input.id)) return false
    const task: DownloadTask = {
      ...input,
      progress: 0,
      speed: '',
      downloaded: '',
      total: '',
      eta: '',
      type: 'download',
      statusText: input.platform === 'steam' ? 'En file d’attente (Steam)…' : 'En file d’attente…'
    }
    queue.value.push(task)
    if (autoStart && !active.value) {
      void processNext()
    }
    return true
  }

  return {
    active,
    queue,
    history,
    hasActivity,
    activeProgress,
    isPaused,
    activeCardVisible,
    setActiveCardVisible,
    isInstalling,
    isQueued,
    queuePosition,
    removeFromQueue,
    togglePause,
    cancelActive,
    clearHistory,
    initListeners,
    enqueue,
    processNext
  }
})
