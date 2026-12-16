<script setup lang="ts">
import { computed } from 'vue'
import { splitUsername } from '@/utils/username'

const props = defineProps<{
  username: string | null | undefined
}>()

const parts = computed(() => splitUsername(props.username))
</script>

<template>
  <span class="username-label">
    <span class="username-name">{{ parts.name }}</span>
    <span v-if="parts.tag" class="username-tag">{{ parts.tag }}</span>
  </span>
</template>

<style scoped>
.username-label {
  display: inline-flex;
  align-items: baseline;
  max-width: 100%;
  min-width: 0;
}

.username-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.username-tag {
  display: inline-block;
  max-width: 0;
  overflow: hidden;
  white-space: nowrap;
  opacity: 0;
  color: var(--text-secondary);
  font-weight: 500;
  transition: max-width 0.2s ease, opacity 0.2s ease;
}

.username-label:hover .username-tag {
  max-width: 8em;
  opacity: 1;
}
</style>
