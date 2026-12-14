<script setup lang="ts">
import { RouterLink, useRoute } from 'vue-router'
import { ref } from 'vue'
import { useFriendsStore } from '../stores/friendsStore'
import { useUpdaterStore } from '../stores/updaterStore'
import DownloadBar from './DownloadBar.vue'

const route = useRoute()
const friendsStore = useFriendsStore()
const updaterStore = useUpdaterStore()

const isActive = (path: string) => route.path === path || route.path.startsWith(path + '/')

const navItems: Array<{ name: string; path: string; icon: string; disabled?: boolean; badge?: string }> = [
  { name: 'Accueil', path: '/home', icon: 'fas fa-home' },
  { name: 'Bibliothèque', path: '/library', icon: 'fas fa-gamepad' },
  { name: 'Boutique', path: '/store', icon: 'fas fa-shopping-bag', disabled: true, badge: 'Bientôt' },
  { name: 'Marketplace', path: '/marketplace', icon: 'fas fa-exchange-alt', disabled: true, badge: 'Bientôt' },
  { name: 'Social', path: '/social', icon: 'fas fa-users' },
  { name: 'Paramètres', path: '/settings', icon: 'fas fa-cog' }
]

const hoveredIndex = ref<number | null>(null)
const isExpanded = ref(false)
</script>

<template>
  <aside class="sidebar" @mouseenter="isExpanded = true" @mouseleave="hoveredIndex = null; isExpanded = false">
    <div class="logo-area">
      <img src="@/assets/images/logo.png" alt="VEXT" class="logo" />
    </div>

    <div class="nav-columns">
      <!-- Icons Column -->
      <div class="icons-column">
        <component
          :is="item.disabled ? 'div' : RouterLink"
          v-for="(item, index) in navItems" 
          :key="item.path" 
          :to="item.disabled ? undefined : item.path" 
          class="icon-item"
          :class="{ 
            active: !item.disabled && isActive(item.path),
            hovered: !item.disabled && hoveredIndex === index,
            disabled: item.disabled
          }"
          :aria-disabled="item.disabled ? 'true' : undefined"
          :title="item.disabled ? 'En cours de développement' : undefined"
          @mouseenter="!item.disabled && (hoveredIndex = index)"
        >
          <div class="icon">
              <i :class="item.icon"></i>
              <span
                v-if="!isExpanded && item.path === '/social' && friendsStore.friendRequests.length > 0"
                class="nav-badge-dot"
              >
                {{ friendsStore.friendRequests.length }}
              </span>
              <span
                v-if="!isExpanded && item.path === '/settings' && updaterStore.status === 'available'"
                class="nav-update-dot"
                title="Mise à jour disponible"
              />
          </div>
          <div class="active-indicator" v-if="!item.disabled && isActive(item.path)"></div>
        </component>
      </div>

      <!-- Labels Column -->
      <div class="labels-column">
        <component
          :is="item.disabled ? 'div' : RouterLink"
          v-for="(item, index) in navItems" 
          :key="item.path" 
          :to="item.disabled ? undefined : item.path" 
          class="label-item"
          :class="{ 
            active: !item.disabled && isActive(item.path),
            hovered: !item.disabled && hoveredIndex === index,
            disabled: item.disabled
          }"
          :aria-disabled="item.disabled ? 'true' : undefined"
          :title="item.disabled ? 'En cours de développement' : undefined"
          @mouseenter="!item.disabled && (hoveredIndex = index)"
        >
          <span class="label">{{ item.name }}</span>
          <span
            v-if="item.disabled && item.badge"
            class="nav-wip-pill"
          >
            {{ item.badge }}
          </span>
          <span
            v-if="item.path === '/social' && friendsStore.friendRequests.length > 0"
            class="nav-badge-pill"
          >
            {{ friendsStore.friendRequests.length }}
          </span>
          <span
            v-if="item.path === '/settings' && updaterStore.status === 'available'"
            class="nav-update-pill"
          >
            MAJ
          </span>
        </component>
      </div>
    </div>
    
    <div class="sidebar-footer">
      <DownloadBar :expanded="isExpanded" />
    </div>
  </aside>
</template>

<style scoped>
.sidebar {
  width: 60px; /* Slimmer collapsed width */
  height: 100vh;
  background: rgba(18, 12, 24, 0.2); /* 80% transparent (0.2 opacity) as requested */
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 20px 0;
  transition: width 0.3s ease, background 0.3s ease;
  z-index: 100;
  overflow: hidden; /* Prevent content spill during transition */
}

.sidebar:hover {
  width: 220px; /* Expand on hover */
  background: rgba(18, 12, 24, 0.95); /* Dark background only on hover for readability */
  backdrop-filter: blur(10px);
}

.logo-area {
  margin-bottom: 40px;
  width: 100%;
  display: flex;
  justify-content: center;
}

.logo {
  width: 45px;
  height: 45px;
  object-fit: contain;
}

.nav-columns {
  display: flex;
  width: 100%;
  flex: 1;
}

/* Icons Column */
.icons-column {
  width: 60px; /* Fixed width matching collapsed state */
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex-shrink: 0;
}

.icon-item {
  height: 50px;
  display: flex;
  justify-content: center;
  align-items: center;
  color: var(--text-secondary);
  position: relative;
  transition: all 0.2s;
}

.icon {
  font-size: 1.2rem;
  position: relative;
}

.nav-badge-dot {
  position: absolute;
  top: -6px;
  right: -8px;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--accent-primary, #ff7eb3);
  color: #fff;
  font-size: 0.65rem;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}

.nav-badge-pill {
  margin-left: auto;
  margin-right: 14px;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--accent-primary, #ff7eb3);
  color: #fff;
  font-size: 0.72rem;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.active-indicator {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 3px;
  background: var(--accent-primary);
  border-radius: 0 4px 4px 0;
  box-shadow: 0 0 10px var(--accent-primary);
}

/* Labels Column */
.labels-column {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow: hidden;
  opacity: 0;
  transform: translateX(-10px);
  transition: all 0.3s ease;
}

.sidebar:hover .labels-column {
  opacity: 1;
  transform: translateX(0);
}

.label-item {
  height: 50px;
  display: flex;
  align-items: center;
  padding-left: 10px;
  color: var(--text-secondary);
  text-decoration: none;
  white-space: nowrap;
  transition: all 0.2s;
  font-weight: 600;
}

/* Shared Hover/Active States */
.icon-item:hover, .label-item:hover,
.icon-item.hovered, .label-item.hovered {
  color: var(--text-primary);
}

/* Apply background only to the label item or both if desired. 
   To make it look like a single row, we might want to apply bg to both or a container.
   Given the split, we apply a subtle bg to both.
*/
.icon-item.hovered, .label-item.hovered {
   background: rgba(255, 255, 255, 0.05);
}

.icon-item.active, .label-item.active {
  color: var(--accent-primary);
}

.icon-item.active {
  background: linear-gradient(90deg, rgba(255, 126, 179, 0.1) 0%, transparent 100%);
}

.label-item.active {
  background: linear-gradient(90deg, transparent 0%, rgba(255, 126, 179, 0.1) 100%); /* Or continue the gradient */
  background: rgba(255, 126, 179, 0.05); /* Simplified for split layout */
}

.sidebar-footer {
  width: 100%;
  margin-top: auto;
  padding-bottom: 16px;
  flex-shrink: 0;
}

.nav-update-dot {
  position: absolute;
  top: -3px;
  right: -5px;
  width: 8px;
  height: 8px;
  border-radius: 9999px;
  background: #34d399;
  box-shadow: 0 0 6px rgba(52, 211, 153, 0.7);
}

.nav-update-pill {
  margin-left: auto;
  margin-right: 12px;
  padding: 1px 7px;
  border-radius: 9999px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: #a5b4fc;
  background: rgba(99, 102, 241, 0.18);
  border: 1px solid rgba(99, 102, 241, 0.35);
}

.icon-item.disabled, .label-item.disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.icon-item.disabled:hover, .label-item.disabled:hover {
  color: var(--text-secondary);
  background: transparent;
}

.nav-wip-pill {
  margin-left: auto;
  margin-right: 12px;
  padding: 1px 7px;
  border-radius: 9999px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: var(--text-secondary);
  background: rgba(148, 163, 184, 0.16);
  border: 1px solid rgba(148, 163, 184, 0.32);
}
</style>
