import { defineStore } from 'pinia'
import { ref } from 'vue'

/** Entrée du menu clic droit personnalisé (une action, ou un séparateur). */
export interface ContextMenuItem {
  label?: string
  icon?: string            // classe Font Awesome, ex. 'fas fa-play'
  action?: () => unknown
  danger?: boolean
  disabled?: boolean
  separator?: boolean
}

/**
 * Menu clic droit unique pour toute l'application (remplace celui du navigateur).
 * Un composant ouvre son propre menu avec `open(event, items)` ; ailleurs, App.vue affiche un menu par défaut.
 */
export const useContextMenuStore = defineStore('contextMenu', () => {
  const visible = ref(false)
  const x = ref(0)
  const y = ref(0)
  const items = ref<ContextMenuItem[]>([])

  const open = (event: MouseEvent, entries: ContextMenuItem[]) => {
    event.preventDefault()
    event.stopPropagation()
    const list = entries.filter((e, i, all) => {
      // pas de séparateur en tête, en fin, ni deux à la suite
      if (!e.separator) return true
      return i > 0 && i < all.length - 1 && !all[i - 1]?.separator
    })
    if (list.length === 0) return
    items.value = list
    x.value = event.clientX
    y.value = event.clientY
    visible.value = true
  }

  const close = () => {
    visible.value = false
  }

  return { visible, x, y, items, open, close }
})
