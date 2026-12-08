<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import tauriAPI from '@/tauri-adapter'

const STAGES = [
  'Connexion aux services VEXT…',
  'Chargement de votre profil…',
  'Synchronisation de votre bibliothèque…',
  'Vérification des mises à jour…',
] as const

const visible = ref(false)
const stageIndex = ref(0)
const progress = ref(0)

let timers: ReturnType<typeof setTimeout>[] = []

const currentStageText = computed(() => STAGES[stageIndex.value] ?? STAGES[STAGES.length - 1])

function clearAllTimers() {
  for (const t of timers) clearTimeout(t)
  timers = []
}

onMounted(async () => {
  if (typeof window === 'undefined') return

  try {
    const autotestDir = await tauriAPI.getAutotestDir()
    if (autotestDir) return
  } catch {
    // Ignore errors and proceed with normal startup splash
  }

  visible.value = true
  progress.value = 12

  // Total ~2.0s across 4 stages (500ms each) before fade-out
  timers.push(
    setTimeout(() => {
      stageIndex.value = 1
      progress.value = 38
    }, 450),
    setTimeout(() => {
      stageIndex.value = 2
      progress.value = 68
    }, 950),
    setTimeout(() => {
      stageIndex.value = 3
      progress.value = 92
    }, 1450),
    setTimeout(() => {
      progress.value = 100
    }, 1850),
    setTimeout(() => {
      visible.value = false
    }, 2050)
  )
})

onUnmounted(() => {
  clearAllTimers()
})
</script>

<template>
  <Transition name="vext-splash-fade">
    <div v-if="visible" class="vext-splash" role="status" aria-live="polite">
      <div class="vext-splash__card">
        <div class="vext-splash__brand">VEXT</div>
        <div class="vext-splash__stage">{{ currentStageText }}</div>
        <div class="vext-splash__track">
          <div class="vext-splash__bar" :style="{ width: `${progress}%` }" />
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.vext-splash {
  position: fixed;
  inset: 0;
  z-index: 99999;
  display: flex;
  align-items: center;
  justify-content: center;
  background: radial-gradient(circle at 50% 35%, rgba(28, 32, 48, 0.96) 0%, #090b10 72%);
  backdrop-filter: blur(14px);
  user-select: none;
}

.vext-splash__card {
  width: min(360px, 84vw);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  text-align: center;
}

.vext-splash__brand {
  font-size: 2rem;
  font-weight: 800;
  letter-spacing: 0.28em;
  color: #f4f6fb;
  text-shadow: 0 0 24px rgba(124, 92, 255, 0.35);
}

.vext-splash__stage {
  min-height: 1.25rem;
  font-size: 0.875rem;
  font-weight: 500;
  color: rgba(226, 232, 240, 0.78);
  letter-spacing: 0.01em;
}

.vext-splash__track {
  width: 100%;
  height: 3px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  overflow: hidden;
}

.vext-splash__bar {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #6366f1 0%, #a855f7 100%);
  transition: width 0.38s cubic-bezier(0.22, 1, 0.36, 1);
}

.vext-splash-fade-enter-active,
.vext-splash-fade-leave-active {
  transition: opacity 0.35s ease;
}

.vext-splash-fade-enter-from,
.vext-splash-fade-leave-to {
  opacity: 0;
}
</style>
