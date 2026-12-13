<script setup lang="ts">
/**
 * Grille de découverte UNIFIÉE : jeux Vext + catalogue Steam (+ Epic plus tard) mélangés, sans sections séparées.
 * Une seule recherche (query) interroge toutes les sources ; les chips (category) trient/filtrent l'ensemble.
 */
import { ref, computed, watch, onMounted } from 'vue'
import axios from 'axios'
import { useRouter } from 'vue-router'
import { useGameStore } from '../stores/gameStore'
import { useSteamPurchaseStore } from '../stores/steamPurchaseStore'
import { useDownloadStore } from '../stores/downloadStore'
import { useToastStore } from '../stores/toastStore'
import { getApiUrl } from '../utils/url'
import tauriAPI from '../tauri-adapter'
import { useContextMenuStore, type ContextMenuItem } from '../stores/contextMenuStore'

const props = defineProps<{ query: string; category: string; genre?: number }>()

interface Card {
  key: string
  source: 'vext' | 'steam'
  title: string
  image: string
  isFree: boolean
  price?: string
  oldPrice?: string
  discount?: number
  rating?: number | null
  appid?: number
  storeUrl?: string
  vextId?: string
}

const router = useRouter()
const gameStore = useGameStore()
const purchase = useSteamPurchaseStore()
const downloadStore = useDownloadStore()
const toastStore = useToastStore()
const defaultImg = `${getApiUrl()}/public/default-game.svg`

const steamItems = ref<Card[]>([])
const searchItems = ref<Card[]>([])
const page = ref(1)
const totalPages = ref(1)
const hasMore = ref(false)
const loading = ref(false)
const error = ref('')
const gridRef = ref<HTMLElement | null>(null)

const CLAIMED_KEY = 'vextClaimedSteamGames'
const loadClaimed = (): string[] => {
  try {
    const raw = localStorage.getItem(CLAIMED_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}
const claimedSteamIds = ref<string[]>(loadClaimed())

const isSearching = computed(() => props.query.trim().length >= 2)
const ownedIds = computed(() => {
  const ids = new Set<string>(claimedSteamIds.value)
  for (const g of (gameStore.steamGames || []) as any[]) {
    const id = g.app_id ?? g.appId ?? g.id
    if (id != null) ids.add(String(id))
  }
  for (const g of (gameStore.allUnifiedGames || []) as any[]) {
    if (g.platform === 'steam') {
      const id = g.app_id ?? g.appId ?? g.id
      if (id != null) ids.add(String(id))
    }
  }
  return ids
})
const installedSteamIds = computed(() => {
  const ids = new Set<string>()
  for (const g of (gameStore.steamGames || []) as any[]) {
    if (g.installed) {
      const id = g.app_id ?? g.appId ?? g.id
      if (id != null) ids.add(String(id))
    }
  }
  return ids
})
const ownedVextIds = computed(() => new Set((gameStore.myGames || []).map((g: any) => String(g._id || g.id || g.folder_name))))

// --- Conversion des sources vers une carte commune -------------------------------------------------
function fromSteam(a: any): Card {
  const p = a.price
  return {
    key: `steam_${a.appid}`,
    source: 'steam',
    title: a.name,
    image: a.image_url,
    isFree: !!a.is_free,
    price: p ? p.final_formatted || `${(p.final / 100).toFixed(2)}` : undefined,
    oldPrice: p && p.discount_percent > 0 ? p.initial_formatted : undefined,
    discount: p?.discount_percent || 0,
    rating: a.review_percent ?? null,
    appid: a.appid,
    storeUrl: a.store_url
  }
}

function fromVext(g: any): Card {
  const price = Number(g.price) || 0
  return {
    key: `vext_${g._id || g.id}`,
    source: 'vext',
    title: g.game_name,
    image: g.image_url || defaultImg,
    isFree: price <= 0,
    price: price > 0 ? `${price} CHF` : undefined,
    rating: g.rating ?? null,
    vextId: g._id || g.id
  }
}

// Jeux Vext mis dans le même flux que les autres (jamais dans une section à part) :
// ils apparaissent là où leurs critères correspondent à la catégorie active.
const vextForCategory = computed<Card[]>(() => {
  if (props.genre) return [] // pas de genre connu pour les jeux Vext
  const games: any[] = gameStore.games || []
  switch (props.category) {
    case 'trending':
    case 'new_releases':
      return games.map(fromVext)
    case 'free':
      return games.filter(g => !(Number(g.price) > 0)).map(fromVext)
    case 'top_rated':
      return games.filter(g => (g.rating || 0) >= 4).map(fromVext)
    default:
      return []
  }
})

const vextMatches = computed<Card[]>(() => {
  const q = props.query.trim().toLowerCase()
  return (gameStore.games || []).filter((g: any) => String(g.game_name || '').toLowerCase().includes(q)).map(fromVext)
})

const cards = computed<Card[]>(() => {
  if (isSearching.value) return dedupe([...vextMatches.value, ...searchItems.value])
  const vext = page.value === 1 ? vextForCategory.value : []
  return dedupe([...vext, ...steamItems.value])
})

const visiblePages = computed<(number | 'ellipsis')[]>(() => {
  const total = totalPages.value
  const current = page.value
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)

  const pages: (number | 'ellipsis')[] = [1]
  const start = Math.max(2, current <= 3 ? 2 : current - 1)
  const end = Math.min(total - 1, current >= total - 2 ? total - 1 : current + 1)

  if (start > 2) pages.push('ellipsis')
  for (let i = start; i <= end; i++) pages.push(i)
  if (end < total - 1) pages.push('ellipsis')
  pages.push(total)
  return pages
})

function dedupe(list: Card[]): Card[] {
  const seen = new Set<string>()
  return list.filter(c => (seen.has(c.key) ? false : (seen.add(c.key), true)))
}

// --- Chargement ------------------------------------------------------------------------------------
async function loadPage(targetPage = 1) {
  if (loading.value || isSearching.value) return
  loading.value = true
  error.value = ''
  try {
    const res = await axios.get('/steam-catalog/browse', {
      params: { sort: props.category, genre: props.genre || undefined, page: targetPage, limit: 48 }
    })
    steamItems.value = (res.data.items || []).map(fromSteam)
    page.value = targetPage
    hasMore.value = !!res.data.hasMore
    totalPages.value = Number(res.data.totalPages) || (hasMore.value ? Math.max(targetPage + 1, totalPages.value) : targetPage)
  } catch (e: any) {
    hasMore.value = false
    error.value = e.response?.status === 401 ? '' : 'Catalogue indisponible pour le moment.'
  } finally {
    loading.value = false
  }
}

function goToPage(target: number) {
  const clamped = Math.min(Math.max(1, target), totalPages.value)
  if (clamped === page.value || loading.value) return
  void loadPage(clamped)
  gridRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

let timer: any = null
watch(() => props.query, (q) => {
  clearTimeout(timer)
  if (q.trim().length < 2) {
    searchItems.value = []
    return
  }
  timer = setTimeout(async () => {
    try {
      const res = await axios.get('/steam-catalog/search', { params: { q: q.trim(), limit: 40 } })
      searchItems.value = (res.data || []).map(fromSteam)
    } catch {
      searchItems.value = []
    }
  }, 300)
})

watch(() => [props.category, props.genre], () => loadPage(1))
onMounted(() => {
  loadPage(1)
  if ((gameStore.steamGames || []).length === 0) {
    void gameStore.scanSteamGames()
  }
})

function claimFreeSteamGame(c: Card) {
  if (!c.appid) return
  const appIdStr = String(c.appid)
  if (!claimedSteamIds.value.includes(appIdStr)) {
    claimedSteamIds.value.push(appIdStr)
    try { localStorage.setItem(CLAIMED_KEY, JSON.stringify(claimedSteamIds.value)) } catch {}
  }
  if (!ownedIds.value.has(appIdStr)) {
    gameStore.claimFreeSteamGame({
      id: appIdStr,
      app_id: appIdStr,
      name: c.title,
      platform: 'steam',
      folder_name: '',
      install_path: '',
      image_url: c.image,
      hero_url: c.image,
      launch_url: `steam://rungameid/${appIdStr}`,
      installed: false,
      genre: ''
    })
  }
  toastStore.success(`« ${c.title} » ajouté à ta bibliothèque !`)
}

function installSteamFromGrid(c: Card) {
  if (!c.appid) return
  const appIdStr = String(c.appid)
  downloadStore.enqueue({
    id: appIdStr,
    name: c.title,
    platform: 'steam',
    appId: appIdStr
  })
}

function launchSteamFromGrid(c: Card) {
  if (!c.appid) return
  void tauriAPI.launchSteamGame(String(c.appid))
}

// --- Actions ---------------------------------------------------------------------------------------
function open(c: Card) {
  if (c.source === 'vext' && c.vextId) router.push({ name: 'game-details', params: { id: c.vextId } })
}

// Menu clic droit d'une carte
const contextMenu = useContextMenuStore()
function openCardMenu(event: MouseEvent, c: Card) {
  const items: ContextMenuItem[] = []
  if (c.source === 'vext') {
    items.push({ label: 'Voir la fiche du jeu', icon: 'fas fa-info-circle', action: () => open(c) })
  } else if (c.appid) {
    const owned = ownedIds.value.has(String(c.appid))
    items.push(owned
      ? { label: 'Déjà dans ta bibliothèque Steam', icon: 'fas fa-check', disabled: true }
      : { label: c.isFree ? 'Obtenir sur Steam' : 'Acheter sur Steam', icon: 'fas fa-shopping-cart', disabled: purchase.isPending(c.appid), action: () => purchase.buy({ appid: c.appid!, name: c.title, store_url: c.storeUrl! }) })
    items.push({ label: 'Page du magasin Steam', icon: 'fab fa-steam', action: () => { void tauriAPI.openExternalUrl(c.storeUrl || `https://store.steampowered.com/app/${c.appid}/`) } })
  }
  items.push({ separator: true }, { label: 'Copier le nom', icon: 'fas fa-copy', action: () => navigator.clipboard.writeText(c.title) })
  contextMenu.open(event, items)
}

// Image Steam absente (jeu récent) : on demande l'adresse exacte au serveur, sinon on masque
async function onImgError(e: Event, c: Card) {
  const img = e.target as HTMLImageElement
  if (c.source !== 'steam' || !c.appid || img.dataset.retried) {
    img.src = defaultImg
    return
  }
  img.dataset.retried = '1'
  try {
    const res = await axios.post('/steam-catalog/images', { appids: [c.appid] })
    const url = res.data?.[c.appid]?.header
    img.src = url && url !== img.src ? url : defaultImg
  } catch {
    img.src = defaultImg
  }
}
</script>

<template>
  <section ref="gridRef" class="discover-grid">
    <p v-if="error" class="dg-msg">{{ error }}</p>
    <p v-else-if="isSearching && cards.length === 0" class="dg-msg">Aucun jeu trouvé pour « {{ query }} ».</p>
    <p v-else-if="!loading && cards.length === 0" class="dg-msg">Aucun jeu à afficher pour le moment.</p>

    <div class="dg-grid">
      <div v-for="c in cards" :key="c.key" class="dg-card" :class="{ clickable: c.source === 'vext' }" @click="open(c)" @contextmenu="openCardMenu($event, c)">
        <div class="dg-img">
          <img :src="c.image" :alt="c.title" loading="lazy" @error="(e: Event) => onImgError(e, c)" />
          <span v-if="c.source === 'vext'" class="dg-badge">VEXT</span>
          <span v-if="c.discount && c.discount > 0" class="dg-discount">-{{ c.discount }}%</span>
        </div>
        <div class="dg-info">
          <h4 :title="c.title">{{ c.title }}</h4>
          <div v-if="c.rating" class="dg-rating"><i class="fas fa-thumbs-up"></i> {{ c.source === 'steam' ? c.rating + '%' : c.rating }}</div>
          <div class="dg-bottom">
            <span class="dg-price">
              <s v-if="c.oldPrice">{{ c.oldPrice }}</s>
              <template v-if="c.isFree">Gratuit</template>
              <template v-else>{{ c.price || 'Voir sur Steam' }}</template>
            </span>

            <template v-if="c.source === 'vext'">
              <button v-if="ownedVextIds.has(String(c.vextId))" class="dg-btn owned" @click.stop="open(c)">
                <i class="fas fa-check"></i> Possédé
              </button>
              <button v-else class="dg-btn" @click.stop="open(c)">
                <i class="fas fa-shopping-cart"></i> {{ c.isFree ? 'Obtenir' : 'Acheter' }}
              </button>
            </template>
            <template v-else>
              <button v-if="installedSteamIds.has(String(c.appid))" class="dg-btn owned" @click.stop="launchSteamFromGrid(c)">
                <i class="fas fa-play"></i> Jouer
              </button>
              <button v-else-if="ownedIds.has(String(c.appid))" class="dg-btn" @click.stop="installSteamFromGrid(c)">
                <i class="fas fa-download"></i> Installer
              </button>
              <button v-else-if="purchase.isPending(c.appid!)" class="dg-btn pending" disabled><i class="fas fa-spinner fa-spin"></i> En attente</button>
              <button v-else-if="c.isFree" class="dg-btn" @click.stop="claimFreeSteamGame(c)">
                <i class="fas fa-plus"></i> Obtenir
              </button>
              <button v-else class="dg-btn" @click.stop="purchase.buy({ appid: c.appid!, name: c.title, store_url: c.storeUrl! })">
                <i class="fas fa-shopping-cart"></i> Acheter
              </button>
            </template>
          </div>
        </div>
      </div>
    </div>

    <p v-if="loading" class="dg-msg">Chargement...</p>
    <nav v-if="!isSearching && totalPages > 1" class="dg-pagination" aria-label="Pagination">
      <button type="button" class="pg-btn pg-nav" :disabled="page <= 1 || loading" title="Première page" @click="goToPage(1)">
        &laquo;
      </button>
      <button type="button" class="pg-btn pg-nav" :disabled="page <= 1 || loading" title="Page précédente" @click="goToPage(page - 1)">
        &lsaquo;
      </button>

      <template v-for="(item, idx) in visiblePages" :key="`${item}-${idx}`">
        <span v-if="item === 'ellipsis'" class="pg-ellipsis">&hellip;</span>
        <button
          v-else
          type="button"
          class="pg-btn"
          :class="{ active: item === page }"
          :disabled="loading"
          @click="goToPage(item)"
        >
          {{ item }}
        </button>
      </template>

      <button type="button" class="pg-btn pg-nav" :disabled="page >= totalPages || loading" title="Page suivante" @click="goToPage(page + 1)">
        &rsaquo;
      </button>
      <button type="button" class="pg-btn pg-nav" :disabled="page >= totalPages || loading" title="Dernière page" @click="goToPage(totalPages)">
        &raquo;
      </button>

      <span class="pg-meta">Page {{ page }} / {{ totalPages }}</span>
    </nav>
  </section>
</template>

<style scoped>
.discover-grid { margin: 10px 0 50px; }
.dg-msg { color: #aaa; padding: 12px 0; text-align: center; }
.dg-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 16px; }
.dg-card { background: rgba(20,14,30,0.7); border: 1px solid rgba(255,255,255,0.08); border-radius: 12px; overflow: hidden; display: flex; flex-direction: column; height: 100%; transition: transform 0.15s, border-color 0.15s; }
.dg-card:hover { transform: translateY(-2px); border-color: rgba(255,126,179,0.45); }
.dg-card.clickable { cursor: pointer; }
.dg-img { position: relative; width: 100%; aspect-ratio: 460 / 215; overflow: hidden; flex-shrink: 0; background: #100b17; }
.dg-img img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }
.dg-badge { position: absolute; top: 8px; left: 8px; background: linear-gradient(135deg, #ff7eb3, #b44cff); color: #fff; font-weight: 800; font-size: 0.7rem; letter-spacing: 1px; padding: 2px 8px; border-radius: 6px; }
.dg-discount { position: absolute; top: 8px; right: 8px; background: #4c6b22; color: #a4d007; font-weight: 700; padding: 2px 8px; border-radius: 6px; font-size: 0.85rem; }
.dg-info { flex: 1; padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 6px; }
.dg-info h4 { margin: 0; font-size: 0.95rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dg-rating { font-size: 0.78rem; color: #8fd18f; }
.dg-bottom { margin-top: auto; display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.dg-price { font-weight: 700; display: flex; flex-direction: column; font-size: 0.9rem; }
.dg-price s { color: #888; font-weight: 400; font-size: 0.75rem; }
.dg-btn { background: linear-gradient(135deg, #1b9fff, #1a5fd8); border: none; color: #fff; padding: 6px 12px; border-radius: 8px; cursor: pointer; font-weight: 600; white-space: nowrap; }
.dg-btn.alt { background: linear-gradient(135deg, #ff7eb3, #b44cff); }
.dg-btn.owned { background: rgba(76,175,80,0.25); color: #7ddc83; cursor: default; }
.dg-btn.pending { background: rgba(255,255,255,0.1); color: #ccc; cursor: default; }
.dg-pagination {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 26px;
  padding: 10px 14px;
  border-radius: 14px;
  background: rgba(20, 14, 30, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.08);
  width: fit-content;
  margin-left: auto;
  margin-right: auto;
  backdrop-filter: blur(10px);
}

.pg-btn {
  min-width: 36px;
  height: 36px;
  padding: 0 10px;
  border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.04);
  color: #cbd5e1;
  font-size: 0.85rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.16s ease;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.pg-btn:hover:not(:disabled):not(.active) {
  background: rgba(255, 126, 179, 0.14);
  border-color: rgba(255, 126, 179, 0.4);
  color: #fff;
}

.pg-btn.active {
  background: linear-gradient(135deg, #ff7eb3, #b44cff);
  border-color: transparent;
  color: #fff;
  box-shadow: 0 4px 14px rgba(255, 126, 179, 0.35);
}

.pg-btn.pg-nav {
  font-size: 1rem;
  font-weight: 700;
}

.pg-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.pg-ellipsis {
  color: #64748b;
  padding: 0 4px;
  font-weight: 700;
  user-select: none;
}

.pg-meta {
  margin-left: 8px;
  padding-left: 10px;
  border-left: 1px solid rgba(255, 255, 255, 0.1);
  font-size: 0.78rem;
  color: #94a3b8;
  font-weight: 600;
  white-space: nowrap;
}
</style>
