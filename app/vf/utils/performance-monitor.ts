import { CELL_LIMIT, CELL_LIMIT_ITEMS, VOROFORCE_PRESET } from '../consts'

export function lighterSettings(preset: VOROFORCE_PRESET, count: number) {
  const minimum =
    preset === VOROFORCE_PRESET.mobile ? CELL_LIMIT.xxs : CELL_LIMIT.sm
  const lower = CELL_LIMIT_ITEMS.findLast(
    (item) => item.value >= minimum && item.value < count,
  )
  if (lower) return { cellLimit: lower.value }
  if (preset === VOROFORCE_PRESET.depth || preset === VOROFORCE_PRESET.chaos)
    return { preset: VOROFORCE_PRESET.minimal }
}

const WARMUP_MS = 5000
const LOW_FPS = 40
const SLOW_WINDOWS = 8

export type PerformanceMonitorApi = ReturnType<typeof initPerformanceMonitor>

export function initPerformanceMonitor() {
  const listeners = new Set<(fps: number) => void>()
  let previous: number | undefined
  let start = 0
  let frames = 0
  let slow = 0
  let total = 0

  return {
    subscribe(listener: (fps: number) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (!listeners.size) previous = undefined
      }
    },
    reset() {
      previous = undefined
    },
    onTick(now = performance.now()) {
      if (!listeners.size) return
      // Ignore startup, suspended tabs and long pauses. Count intervals
      // between frames, keeping the last timestamp as the next boundary.
      if (previous === undefined || now - previous > 500 || now < previous) {
        previous = now
        start = now + WARMUP_MS
        frames = slow = total = 0
        return
      }
      previous = now
      if (now <= start) return
      frames++
      const elapsed = now - start
      if (elapsed < 1000) return
      const fps = (frames * 1000) / elapsed
      start = now
      frames = 0
      if (fps >= LOW_FPS) {
        slow = total = 0
        return
      }
      total += fps
      if (++slow < SLOW_WINDOWS) return
      const average = Math.round(total / slow)
      slow = total = 0
      for (const listener of listeners) listener(average)
    },
  }
}
