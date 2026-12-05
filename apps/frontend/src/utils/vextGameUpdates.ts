import { reactive } from 'vue'
import axios from 'axios'
import tauriAPI from '../tauri-adapter'
import { getLibraries, getDefaultLibrary } from './vextLibraries'

/** Mise à jour disponible pour un jeu Vext installé (version installée < version publiée). */
export interface VextUpdateInfo {
  installed: string
  latest: string
  installPath: string
  downloadUrl: string
}

/** Mises à jour disponibles, par nom de dossier du jeu. */
export const vextUpdates = reactive<Record<string, VextUpdateInfo>>({})

/** Compare deux versions « 1.2.3 » (le « v » initial et un suffixe -beta sont ignorés). */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => v.trim().replace(/^v/i, '').split('-')[0]!.split('.').map(n => parseInt(n, 10) || 0)
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d !== 0) return d > 0 ? 1 : -1
  }
  return 0
}

function candidateLibraries(): string[] {
  const legacy = localStorage.getItem('vextInstallPath') || localStorage.getItem('etherInstallPath') || ''
  return [...new Set([getDefaultLibrary(), ...getLibraries(), legacy].filter(Boolean))]
}

/** Version installée (et bibliothèque où le jeu se trouve), ou null s'il n'est pas installé. */
export async function findInstalledVersion(folderName: string): Promise<{ version: string; installPath: string } | null> {
  for (const lib of candidateLibraries()) {
    const v = await tauriAPI.getInstalledVersion(lib, folderName)
    if (v) return { version: v, installPath: lib }
  }
  return null
}

/** Compare la version installée à celle publiée sur Vext ; met à jour `vextUpdates`. */
export async function checkVextUpdate(folderName: string): Promise<VextUpdateInfo | null> {
  if (!folderName || !(window as any).__TAURI_INTERNALS__) return null
  const installed = await findInstalledVersion(folderName)
  if (installed) {
    try {
      const m = (await axios.get(`/games/${folderName}/manifest`)).data
      const latest: string | undefined = m?.version
      const downloadUrl: string | undefined = m?.downloadUrl || m?.zipUrl
      if (latest && downloadUrl && compareVersions(latest, installed.version) > 0) {
        const info = { installed: installed.version, latest, installPath: installed.installPath, downloadUrl }
        vextUpdates[folderName] = info
        return info
      }
    } catch { /* hors ligne : pas de mise à jour proposée */ }
  }
  delete vextUpdates[folderName]
  return null
}

/** Vérifie tous les jeux Vext installés (en parallèle). */
export async function checkAllVextUpdates(folderNames: string[]): Promise<void> {
  await Promise.allSettled([...new Set(folderNames.filter(Boolean))].map(f => checkVextUpdate(f)))
}

export function hasVextUpdate(folderName?: string | null): boolean {
  return !!folderName && !!vextUpdates[folderName]
}
