import type { Router } from 'vue-router'
import tauriAPI from '@/tauri-adapter'
import { useDownloadStore } from '@/stores/downloadStore'
import { useNotificationStore } from '@/stores/notificationStore'
import { DEFAULT_AVATAR_SRC } from '@/utils/avatar'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Untranslated vue-i18n keys (e.g. `settings.tabs.Storage`) visible on the current page. */
function findRawI18nKeys(): string[] {
  const text = document.body?.innerText || ''
  return [...new Set(text.match(/\bsettings\.[a-z_]+\.[A-Za-z_]+\b/g) || [])]
}

/** Avatar images that failed to load even after the placeholder fallback. */
function findBrokenAvatars(): string[] {
  return [...document.querySelectorAll<HTMLImageElement>('img')]
    .filter((img) => img.complete && img.naturalWidth === 0 && img.getAttribute('src') !== DEFAULT_AVATAR_SRC)
    .filter((img) => /avatar|pdp|friend/i.test(`${img.className} ${img.parentElement?.className || ''}`))
    .map((img) => img.getAttribute('src') || '(empty src)')
}

export async function runLauncherAutotestIfRequested(router: Router) {
  const dir = await tauriAPI.getAutotestDir()
  if (!dir) return

  const lines: string[] = []
  const errors: string[] = []
  const log = (msg: string) => lines.push(`[${new Date().toISOString()}] ${msg}`)

  const onError = (e: ErrorEvent) => errors.push(`Erreur JS: ${e.message}`)
  const onRej = (e: PromiseRejectionEvent) => errors.push(`Rejet promesse: ${String(e.reason)}`)
  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onRej)

  try {
    log(`Autotest launcher démarré (sortie: ${dir})`)

    for (const route of ['/library', '/store', '/social', '/settings']) {
      await router.push(route)
      await sleep(600)
      const cur = router.currentRoute.value.path
      if (cur !== route) {
        errors.push(`Navigation échouée vers ${route} (actuel: ${cur})`)
      } else {
        log(`Navigation OK: ${route}`)
      }
      const rawKeys = findRawI18nKeys()
      if (rawKeys.length) errors.push(`Clés de traduction brutes sur ${route}: ${rawKeys.join(', ')}`)
      const brokenAvatars = findBrokenAvatars()
      if (brokenAvatars.length) errors.push(`Avatars cassés sur ${route}: ${brokenAvatars.join(', ')}`)
    }
    log('Traductions et avatars vérifiés sur chaque page')

    const notificationStore = useNotificationStore()
    await notificationStore.fetchNotifications()
    if (!notificationStore.loaded) {
      errors.push('Notifications: chargement depuis le serveur impossible')
    } else {
      if (notificationStore.notifications.some((n) => /Bienvenue sur VEXT|VEXT Chess/.test(n.message))) {
        errors.push('Notifications: une notification de test codée en dur est encore affichée')
      }
      await notificationStore.markAllAsRead()
      await notificationStore.fetchNotifications()
      if (notificationStore.unreadCount !== 0) errors.push('Notifications: « Tout marquer comme lu » ne tient pas après rechargement')
      else log('Notifications persistées et marquées comme lues OK')
    }

    const downloadStore = useDownloadStore()
    downloadStore.clearHistory()
    const enqueued = downloadStore.enqueue({ id: 'autotest-vext', name: 'Autotest Game', platform: 'vext' }, false)
    if (!enqueued) errors.push('enqueue(autotest-vext) a retourné false')
    downloadStore.removeFromQueue('autotest-vext')
    if (downloadStore.isQueued('autotest-vext')) errors.push('removeFromQueue a échoué')

    downloadStore.active = {
      id: 'autotest-active',
      name: 'Autotest Active',
      platform: 'vext',
      progress: 50,
      speed: '10 Mo/s',
      downloaded: '500 Mo',
      total: '1 Go',
      eta: '50s',
      type: 'download',
      statusText: '10 Mo/s'
    }
    downloadStore.togglePause()
    if (!downloadStore.isPaused) errors.push('togglePause() n’a pas activé la pause')
    downloadStore.togglePause()
    if (downloadStore.isPaused) errors.push('togglePause() n’a pas repris le téléchargement')
    downloadStore.cancelActive()
    if (downloadStore.active !== null) errors.push('cancelActive() n’a pas nettoyé active')
    if (downloadStore.history[0]?.status !== 'cancelled') errors.push('cancelActive() n’a pas enregistré cancelled dans history')
    if (downloadStore.hasActivity) errors.push('Widget de téléchargement encore actif après la fin du téléchargement')
    downloadStore.clearHistory()
    log('DownloadManager (file, pause, reprise, annulation, historique) OK')

    const steamVisible = await tauriAPI.isSteamWindowVisible()
    if (steamVisible) {
      errors.push('Fenêtre Steam détectée au premier plan pendant le test')
    } else {
      log('Steam discret (aucune fenêtre ouverte) OK')
    }
  } catch (err: any) {
    errors.push(`Exception autotest: ${err?.message || String(err)}`)
  } finally {
    window.removeEventListener('error', onError)
    window.removeEventListener('unhandledrejection', onRej)
  }

  const verdict = errors.length === 0
    ? 'VERDICT : OK — 0 erreur(s)'
    : `VERDICT : ECHEC — ${errors.length} erreur(s)\n` + errors.map((e) => `  - ${e}`).join('\n')

  const report = `${verdict}\n\n${lines.join('\n')}\n`
  await tauriAPI.writeAutotestReport(dir, report, true)
}
