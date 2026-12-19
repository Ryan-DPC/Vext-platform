<script setup lang="ts">
import { computed } from 'vue'

interface ActivityPoint {
  date: string
  hours: string | number
}

const props = defineProps<{
  activityData: ActivityPoint[]
}>()

interface DayBar {
  key: string
  label: string
  minutes: number
  ratio: number
  isToday: boolean
}

const formatMinutes = (minutes: number): string => {
  if (minutes <= 0) return '0 min'
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`
}

const todayKey = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Zurich' })

const days = computed<DayBar[]>(() => {
  const points = props.activityData.map((point) => ({
    key: point.date,
    minutes: Math.max(0, Math.round(Number(point.hours) * 60) || 0)
  }))
  const maxMinutes = Math.max(...points.map((p) => p.minutes), 0)

  return points.map((point) => {
    const date = new Date(`${point.key}T12:00:00`)
    const label = Number.isNaN(date.getTime())
      ? point.key
      : date.toLocaleDateString('fr-CH', { weekday: 'short' }).replace('.', '')
    return {
      key: point.key,
      label,
      minutes: point.minutes,
      ratio: maxMinutes > 0 ? point.minutes / maxMinutes : 0,
      isToday: point.key === todayKey
    }
  })
})

const weekTotal = computed(() => days.value.reduce((sum, day) => sum + day.minutes, 0))
const hasActivity = computed(() => weekTotal.value > 0)
</script>

<template>
  <div class="activity-chart">
    <div class="activity-head">
      <span class="activity-title">Activité des 7 derniers jours</span>
      <span class="activity-total">{{ formatMinutes(weekTotal) }}</span>
    </div>

    <div class="activity-bars" :class="{ empty: !hasActivity }">
      <div
        v-for="day in days"
        :key="day.key"
        class="activity-day"
        :class="{ today: day.isToday }"
        :title="`${day.label} · ${formatMinutes(day.minutes)}`"
      >
        <span class="day-value">{{ day.minutes > 0 ? formatMinutes(day.minutes) : '' }}</span>
        <div class="day-track">
          <div class="day-fill" :style="{ height: `${Math.max(day.ratio * 100, day.minutes > 0 ? 6 : 0)}%` }"></div>
        </div>
        <span class="day-label">{{ day.label }}</span>
      </div>
      <p v-if="!hasActivity" class="activity-empty">Aucune session cette semaine.</p>
    </div>
  </div>
</template>

<style scoped>
.activity-chart {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.activity-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.activity-title {
  font-size: 0.78rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-secondary);
}

.activity-total {
  font-size: 0.85rem;
  font-weight: 700;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

.activity-bars {
  position: relative;
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 10px;
  height: 170px;
}

.activity-day {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.day-value {
  height: 14px;
  font-size: 0.7rem;
  font-weight: 600;
  color: var(--text-secondary);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.day-track {
  flex: 1;
  width: 100%;
  max-width: 38px;
  display: flex;
  align-items: flex-end;
  border-radius: 8px;
  background: rgba(148, 163, 184, 0.08);
  overflow: hidden;
}

.day-fill {
  width: 100%;
  border-radius: 8px;
  background: linear-gradient(180deg, var(--accent-primary) 0%, color-mix(in srgb, var(--accent-primary) 55%, transparent) 100%);
  transition: height 0.4s ease;
}

.day-label {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--text-secondary);
  text-transform: capitalize;
}

.activity-day.today .day-label {
  color: var(--text-primary);
}

.activity-day.today .day-track {
  box-shadow: inset 0 0 0 1px var(--glass-border);
}

.activity-empty {
  position: absolute;
  inset: 0 0 24px;
  margin: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 0.85rem;
  color: var(--text-secondary);
  pointer-events: none;
}
</style>
