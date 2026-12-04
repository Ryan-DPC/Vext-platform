<script setup lang="ts">
/**
 * Menu clic droit personnalisé de toute l'application.
 * - Les composants ouvrent un menu contextuel via useContextMenuStore().open(event, items).
 * - Partout ailleurs, on remplace le menu du navigateur par un menu par défaut
 *   (copier / coller dans les champs, retour, actualiser).
 */
import { ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { useContextMenuStore, type ContextMenuItem } from '../stores/contextMenuStore'

const menu = useContextMenuStore()
const router = useRouter()
const el = ref<HTMLElement | null>(null)
const pos = ref({ left: 0, top: 0 })

// Garde le menu dans la fenêtre
watch(() => [menu.visible, menu.x, menu.y], async () => {
  if (!menu.visible) return
  pos.value = { left: menu.x, top: menu.y }
  await nextTick()
  const r = el.value?.getBoundingClientRect()
  if (!r) return
  pos.value = {
    left: Math.max(4, Math.min(menu.x, window.innerWidth - r.width - 4)),
    top: Math.max(4, Math.min(menu.y, window.innerHeight - r.height - 4))
  }
})

const run = async (item: ContextMenuItem) => {
  if (item.disabled || item.separator) return
  menu.close()
  try {
    await item.action?.()
  } catch (e) {
    console.error('Action du menu contextuel :', e)
  }
}

const isEditable = (t: EventTarget | null): t is HTMLInputElement | HTMLTextAreaElement | HTMLElement => {
  const node = t as HTMLElement | null
  if (!node) return false
  if (node.isContentEditable) return true
  if (node instanceof HTMLTextAreaElement) return !node.readOnly && !node.disabled
  if (node instanceof HTMLInputElement) {
    return !node.readOnly && !node.disabled && ['text', 'search', 'email', 'password', 'url', 'number', 'tel', ''].includes(node.type)
  }
  return false
}

const defaultMenu = (e: MouseEvent) => {
  const items: ContextMenuItem[] = []
  const target = e.target
  const selection = window.getSelection()?.toString() || ''

  if (isEditable(target)) {
    const field = target as HTMLInputElement
    const hasSel = field.selectionStart != null ? field.selectionStart !== field.selectionEnd : !!selection
    items.push(
      { label: 'Couper', icon: 'fas fa-cut', disabled: !hasSel, action: () => { field.focus(); document.execCommand('cut') } },
      { label: 'Copier', icon: 'fas fa-copy', disabled: !hasSel, action: () => { field.focus(); document.execCommand('copy') } },
      {
        label: 'Coller', icon: 'fas fa-paste', action: async () => {
          field.focus()
          try {
            const text = await navigator.clipboard.readText()
            document.execCommand('insertText', false, text)
          } catch {
            document.execCommand('paste')
          }
        }
      },
      { label: 'Tout sélectionner', icon: 'fas fa-i-cursor', action: () => { field.focus(); (field as HTMLInputElement).select?.() } },
      { separator: true }
    )
  } else if (selection) {
    items.push(
      { label: 'Copier', icon: 'fas fa-copy', action: () => navigator.clipboard.writeText(selection).catch(() => document.execCommand('copy')) },
      { separator: true }
    )
  }

  items.push(
    { label: 'Retour', icon: 'fas fa-arrow-left', disabled: window.history.length <= 1, action: () => router.back() },
    { label: 'Avancer', icon: 'fas fa-arrow-right', action: () => router.forward() },
    { label: 'Actualiser', icon: 'fas fa-redo', action: () => window.location.reload() }
  )
  menu.open(e, items)
}

// Clic droit non géré par un composant : menu par défaut (jamais celui du navigateur)
const onContextMenu = (e: MouseEvent) => {
  if (e.defaultPrevented) return // un composant a déjà ouvert son propre menu
  defaultMenu(e)
}
const onPointerDown = (e: MouseEvent) => {
  if (menu.visible && el.value && !el.value.contains(e.target as Node)) menu.close()
}
const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') menu.close() }
const onBlur = () => menu.close()

onMounted(() => {
  document.addEventListener('contextmenu', onContextMenu)
  document.addEventListener('mousedown', onPointerDown, true)
  document.addEventListener('keydown', onKey)
  window.addEventListener('blur', onBlur)
  window.addEventListener('resize', onBlur)
  document.addEventListener('scroll', onBlur, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('contextmenu', onContextMenu)
  document.removeEventListener('mousedown', onPointerDown, true)
  document.removeEventListener('keydown', onKey)
  window.removeEventListener('blur', onBlur)
  window.removeEventListener('resize', onBlur)
  document.removeEventListener('scroll', onBlur, true)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="ctx-fade">
      <div
        v-if="menu.visible"
        ref="el"
        class="ctx-menu"
        role="menu"
        :style="{ left: pos.left + 'px', top: pos.top + 'px' }"
        @contextmenu.prevent
      >
        <template v-for="(item, i) in menu.items" :key="i">
          <div v-if="item.separator" class="ctx-sep"></div>
          <button
            v-else
            type="button"
            role="menuitem"
            class="ctx-item"
            :class="{ danger: item.danger, disabled: item.disabled }"
            :disabled="item.disabled"
            @click="run(item)"
          >
            <i v-if="item.icon" :class="item.icon" class="ctx-icon"></i>
            <span v-else class="ctx-icon"></span>
            <span>{{ item.label }}</span>
          </button>
        </template>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.ctx-menu {
  position: fixed;
  z-index: 10000;
  min-width: 210px;
  padding: 6px;
  background: rgba(24, 16, 34, 0.97);
  border: 1px solid rgba(255, 126, 179, 0.25);
  border-radius: 10px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(10px);
  user-select: none;
}
.ctx-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #eee;
  font-size: 0.88rem;
  text-align: left;
  cursor: pointer;
}
.ctx-item:hover:not(.disabled) { background: rgba(255, 126, 179, 0.16); color: #fff; }
.ctx-item.danger { color: #ff7b7b; }
.ctx-item.danger:hover:not(.disabled) { background: rgba(239, 68, 68, 0.18); }
.ctx-item.disabled { opacity: 0.4; cursor: default; }
.ctx-icon { width: 16px; text-align: center; color: #ff7eb3; }
.ctx-item.danger .ctx-icon { color: #ff7b7b; }
.ctx-sep { height: 1px; margin: 5px 4px; background: rgba(255, 255, 255, 0.08); }
.ctx-fade-enter-active, .ctx-fade-leave-active { transition: opacity 0.1s, transform 0.1s; }
.ctx-fade-enter-from, .ctx-fade-leave-to { opacity: 0; transform: scale(0.97); }
</style>
