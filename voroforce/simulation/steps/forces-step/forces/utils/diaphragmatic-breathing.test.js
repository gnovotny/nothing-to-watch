import { expect, test } from 'vitest'
import { previewBreath } from './diaphragmatic-breathing'

test('preview breaths vary between cycles and join smoothly at rest', () => {
  expect(previewBreath(0.45)).not.toBe(previewBreath(1.45))
  for (let cycle = 1; cycle <= 5; cycle++) {
    expect(previewBreath(cycle)).toBe(0)
    expect(previewBreath(cycle - 0.001)).toBeLessThan(0.001)
    expect(previewBreath(cycle + 0.001)).toBeLessThan(0.001)
  }
})

test('a six-second breath stays continuous across 60 Hz simulation ticks', () => {
  let peakChange = 0
  for (let i = 0; i < 3600; i++) {
    const change = previewBreath((i + 1) / 360) - previewBreath(i / 360)
    peakChange = Math.max(peakChange, Math.abs(change))
  }
  expect(peakChange).toBeLessThan(0.02)
})
