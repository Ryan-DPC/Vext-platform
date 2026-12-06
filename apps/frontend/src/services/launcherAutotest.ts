import type { Router } from 'vue-router'
import tauriAPI from '@/tauri-adapter'
import { useDownloadStore } from '@/stores/downloadStore'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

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
