import { expect, test, vi } from 'vitest'
import { VOROFORCE_PRESET as preset } from '../consts'
import { initPerformanceMonitor, lighterSettings } from './performance-monitor'

function sample() {
  const monitor = initPerformanceMonitor()
  const report = vi.fn()
  const stop = monitor.subscribe(report)
  let now = 0
  monitor.onTick(now)
  function play(seconds: number, fps = 25) {
    for (let i = 0; i < seconds * fps; i++) {
      now += 1000 / fps
      monitor.onTick(now)
    }
  }
  return {
    monitor,
    report,
    stop,
    play,
    pause: () => {
      now += 1000
    },
  }
}

test('requires eight consecutive slow seconds after warmup', () => {
  const { play, report } = sample()
  play(12)
  expect(report).not.toHaveBeenCalled()
  play(1, 40)
  play(7)
  expect(report).not.toHaveBeenCalled()
  play(1)
  expect(report).toHaveBeenCalledWith(25)
})

test('a pause or visibility change discards earlier slow frames', () => {
  const { monitor, play, report, pause, stop } = sample()
  play(12)
  pause()
  play(12)
  monitor.reset()
  play(12)
  stop()
  play(16)
  expect(report).not.toHaveBeenCalled()
})

test('uses live film counts and respects the minimum for each preset', () => {
  expect(lighterSettings(preset.minimal, 100000)).toEqual({ cellLimit: 50000 })
  expect(lighterSettings(preset.depth, 50000)).toEqual({ cellLimit: 25000 })
  expect(lighterSettings(preset.depth, 25000)).toEqual({
    preset: preset.minimal,
  })
  expect(lighterSettings(preset.minimal, 25000)).toBeUndefined()
  expect(lighterSettings(preset.mobile, 10000)).toEqual({ cellLimit: 5000 })
  expect(lighterSettings(preset.mobile, 5000)).toBeUndefined()
})
