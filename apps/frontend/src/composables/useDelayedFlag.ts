import { getCurrentScope, onScopeDispose, ref, watch, type Ref, type WatchSource } from 'vue'

export const DEFAULT_LOADING_DELAY_MS = 200

/**
 * Mirrors a boolean source, but only turns on once the source has stayed true
 * for `delayMs`. Turning off is immediate.
 *
 * Used to show loading indicators (skeletons, spinners) only for slow requests,
 * so fast responses go straight to the final content without a visible flash.
 */
export function useDelayedFlag(source: WatchSource<boolean>, delayMs = DEFAULT_LOADING_DELAY_MS): Readonly<Ref<boolean>> {
  const flag = ref(false)
  let timer: ReturnType<typeof setTimeout> | null = null

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  watch(
    source,
    (active) => {
      clearTimer()
      if (!active) {
        flag.value = false
        return
      }
      if (delayMs <= 0) {
        flag.value = true
        return
      }
      timer = setTimeout(() => {
        timer = null
        flag.value = true
      }, delayMs)
    },
    { immediate: true }
  )

  if (getCurrentScope()) onScopeDispose(clearTimer)

  return flag
}
