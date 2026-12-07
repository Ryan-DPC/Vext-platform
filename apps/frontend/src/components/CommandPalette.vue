<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useFriendsStore } from '@/stores/friendsStore'
import { useGameStore } from '@/stores/gameStore'

interface PaletteItem {
  id: string
  label: string
  category: 'Navigation' | 'Amis' | 'Bibliothèque'
  subtitle?: string
  action: () => void
}

const router = useRouter()
const friendsStore = useFriendsStore()
const gameStore = useGameStore()

const isOpen = ref(false)
const query = ref('')
const selectedIndex = ref(0)
const inputRef = ref<HTMLInputElement | null>(null)

const quickRoutes: Omit<PaletteItem, 'action'>[] = [
  { id: 'route-home', label: 'Accueil', category: 'Navigation', subtitle: '/home' },
  { id: 'route-library', label: 'Bibliothèque', category: 'Navigation', subtitle: '/library' },
  { id: 'route-store', label: 'Boutique', category: 'Navigation', subtitle: '/store' },
  { id: 'route-social', label: 'Social', category: 'Navigation', subtitle: '/social' },
  { id: 'route-settings', label: 'Paramètres', category: 'Navigation', subtitle: '/settings' }
]

const allItems = computed<PaletteItem[]>(() => {
  const routes: PaletteItem[] = quickRoutes.map((r) => ({
    ...r,
    action: () => router.push(r.subtitle!)
  }))

  const friends: PaletteItem[] = (friendsStore.friends || []).map((friend) => ({
    id: `friend-${friend.id}`,
    label: friend.username,
    category: 'Amis',
    subtitle: friend.status === 'in-game' && friend.currentGame
      ? `En jeu : ${friend.currentGame}`
      : friend.status === 'online'
        ? 'En ligne'
        : 'Hors ligne',
    action: () => router.push(`/chat/${friend.id}`)
  }))

  const seenGameIds = new Set<string>()
  const mergedGames = [...(gameStore.allUnifiedGames || []), ...(gameStore.games || [])]
  const games: PaletteItem[] = []
  for (const game of mergedGames as any[]) {
    const idKey = String(game?._id ?? game?.id ?? '')
    if (!idKey || seenGameIds.has(idKey)) continue
    seenGameIds.add(idKey)
    games.push({
      id: `game-${idKey}`,
      label: game.game_name || game.name || 'Jeu',
      category: 'Bibliothèque',
      subtitle: game.genre || game.platform || 'Bibliothèque',
      action: () => {
        if (game.is_third_party) {
          router.push('/library')
        } else {
          router.push(`/games/details/${idKey}`)
        }
      }
    })
  }

  return [...routes, ...friends, ...games]
})

const filteredItems = computed<PaletteItem[]>(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return allItems.value.slice(0, 12)
  return allItems.value
    .filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.subtitle && item.subtitle.toLowerCase().includes(q))
    )
    .slice(0, 15)
})

watch(filteredItems, (items) => {
  if (selectedIndex.value >= items.length) {
    selectedIndex.value = Math.max(0, items.length - 1)
  }
})

const openPalette = async () => {
  isOpen.value = true
  query.value = ''
  selectedIndex.value = 0
  await nextTick()
  inputRef.value?.focus()
}

const closePalette = () => {
  isOpen.value = false
}

const selectItem = (item: PaletteItem) => {
  const action = item.action
  closePalette()
  void action()
}

const onKeyDown = (e: KeyboardEvent) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    if (isOpen.value) closePalette()
    else openPalette()
    return
  }

  if (!isOpen.value) return

  if (e.key === 'Escape') {
    e.preventDefault()
    closePalette()
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    if (filteredItems.value.length > 0) {
      selectedIndex.value = (selectedIndex.value + 1) % filteredItems.value.length
    }
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    if (filteredItems.value.length > 0) {
      selectedIndex.value =
        (selectedIndex.value - 1 + filteredItems.value.length) % filteredItems.value.length
    }
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const item = filteredItems.value[selectedIndex.value]
    if (item) selectItem(item)
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown)
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="isOpen"
      class="cmd-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Palette de commandes"
      @click.self="closePalette"
    >
      <div class="cmd-modal">
        <div class="cmd-input-wrap">
          <input
            ref="inputRef"
            v-model="query"
            type="text"
            class="cmd-input"
            placeholder="Rechercher une page, un ami ou un jeu..."
          />
          <kbd class="cmd-kbd">Esc</kbd>
        </div>

        <ul v-if="filteredItems.length > 0" class="cmd-list">
          <li
            v-for="(item, idx) in filteredItems"
            :key="item.id"
            class="cmd-row"
          >
            <button
              type="button"
              class="cmd-item"
              :class="{ 'cmd-item--active': idx === selectedIndex }"
              @mouseenter="selectedIndex = idx"
              @click="selectItem(item)"
            >
              <div class="cmd-item__main">
                <span class="cmd-item__label">{{ item.label }}</span>
                <span v-if="item.subtitle" class="cmd-item__sub">{{ item.subtitle }}</span>
              </div>
              <span class="cmd-item__cat">{{ item.category }}</span>
            </button>
          </li>
        </ul>

        <div v-else class="cmd-empty">
          Aucun résultat pour « {{ query }} »
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.cmd-overlay {
  position: fixed;
  inset: 0;
  z-index: 11000;
  background: rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 14vh;
}

.cmd-modal {
  width: min(560px, calc(100vw - 32px));
  background: #18181b;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 12px;
  box-shadow: 0 24px 48px rgba(0, 0, 0, 0.55);
  overflow: hidden;
  color: #f4f4f5;
}

.cmd-input-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 14px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}

.cmd-input {
  flex: 1;
  background: transparent;
  border: none;
  outline: none;
  color: #f4f4f5;
  font-size: 14px;
}

.cmd-input::placeholder {
  color: #71717a;
}

.cmd-kbd {
  font-size: 11px;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.08);
  color: #a1a1aa;
}

.cmd-list {
  list-style: none;
  margin: 0;
  padding: 6px;
  max-height: 340px;
  overflow-y: auto;
}

.cmd-item {
  width: 100%;
  border: none;
  background: transparent;
  color: inherit;
  text-align: left;
  font: inherit;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 10px;
  border-radius: 8px;
  cursor: pointer;
}

.cmd-item--active {
  background: rgba(99, 102, 241, 0.22);
}

.cmd-item__main {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.cmd-item__label {
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cmd-item__sub {
  font-size: 11px;
  color: #a1a1aa;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cmd-item__cat {
  font-size: 11px;
  color: #a1a1aa;
  background: rgba(255, 255, 255, 0.06);
  padding: 2px 8px;
  border-radius: 9999px;
  flex-shrink: 0;
}

.cmd-empty {
  padding: 24px 16px;
  text-align: center;
  font-size: 13px;
  color: #71717a;
}
</style>
