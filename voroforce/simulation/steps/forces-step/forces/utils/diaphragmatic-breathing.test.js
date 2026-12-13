import { expect, test } from 'vitest'
import { breathTiming, previewBreath } from './diaphragmatic-breathing'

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

test('local breathing stays bounded and smooth across cycles', () => {
  let peakLag = 0
  let peakStretch = 0
  let peakChange = 0
  let previous
  for (let i = 0; i < 3600; i++) {
    const cycles = i / 360
    const timing = breathTiming(cycles, previewBreath(cycles), 0.1)
    const [lag, horizontal, diagonal] = timing
    peakLag = Math.max(peakLag, Math.abs(lag))
    peakStretch = Math.max(peakStretch, Math.hypot(horizontal, diagonal))
    if (previous) {
      for (let k = 0; k < 3; k++)
        peakChange = Math.max(peakChange, Math.abs(timing[k] - previous[k]))
    }
    previous = timing
  }
  expect(peakLag).toBeLessThan(0.03)
  expect(peakStretch).toBeLessThan(0.065)
  expect(peakChange).toBeLessThan(0.003)
})

test('outer rows lag the breath and the leading direction varies across cycles', () => {
  const sample = (t) => breathTiming(t, previewBreath(t), 0.1)
  expect(sample(0.25)[0]).toBeGreaterThan(0)
  expect(sample(0.75)[0]).toBeLessThan(0)
  expect(sample(0.25)[2]).not.toBeCloseTo(sample(1.25)[2], 3)
  expect(
    breathTiming(0.25, previewBreath(0.25), 0).every((value) => value === 0),
  ).toBe(true)
})
