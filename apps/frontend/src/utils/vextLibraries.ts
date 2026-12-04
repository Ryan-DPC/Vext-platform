/**
 * Disques de bibliothèque VEXT (comme les « dossiers de bibliothèque » de Steam).
 * - Plusieurs disques peuvent être ajoutés ; l'un d'eux est le disque par défaut (vextInstallPath, gardé pour compatibilité).
 * - Les jeux Steam installés via Vext vont dans la bibliothèque Steam du même disque (créée si besoin côté Rust).
 */
const LIST_KEY = 'vextLibraries'
const DEFAULT_KEY = 'vextInstallPath'

const read = (key: string): string | null => {
  try { return localStorage.getItem(key) } catch { return null }
}
const write = (key: string, value: string) => {
  try { localStorage.setItem(key, value) } catch { /* stockage indisponible */ }
}

const norm = (p: string) => p.trim().replace(/[\\/]+$/, '').toUpperCase()

export function getDefaultLibrary(): string {
  return read(DEFAULT_KEY) || read('etherInstallPath') || ''
}

export function getLibraries(): string[] {
  let list: string[] = []
  try { list = JSON.parse(read(LIST_KEY) || '[]') } catch { list = [] }
  const def = getDefaultLibrary()
  if (def && !list.some(p => norm(p) === norm(def))) list.unshift(def)
  return list.filter((p, i) => p && list.findIndex(q => norm(q) === norm(p)) === i)
}

export function addLibrary(path: string, makeDefault = false) {
  const list = getLibraries()
  if (!list.some(p => norm(p) === norm(path))) list.push(path)
  write(LIST_KEY, JSON.stringify(list))
  if (makeDefault || !getDefaultLibrary()) write(DEFAULT_KEY, path)
}

export function removeLibrary(path: string) {
  const list = getLibraries().filter(p => norm(p) !== norm(path))
  write(LIST_KEY, JSON.stringify(list))
  if (norm(getDefaultLibrary()) === norm(path)) write(DEFAULT_KEY, list[0] || '')
}

export function setDefaultLibrary(path: string) {
  addLibrary(path, true)
}

/** Lettre de lecteur ("D:\\") d'un chemin de bibliothèque, pour la bibliothèque Steam du même disque. */
export function driveOf(path: string): string | undefined {
  const m = /^([A-Za-z]):/.exec(path || '')
  return m && m[1] ? `${m[1].toUpperCase()}:\\` : undefined
}
