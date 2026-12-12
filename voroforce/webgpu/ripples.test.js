import { expect, test } from 'vitest'
import { Ripples } from './ripples'

test('a gesture leaves a fixed wake, then a single pulse when it stops', () => {
  const ripples = new Ripples()
  for (let i = 0; i <= 60; i++)
    ripples.update(Math.min(i, 12) * 4, 0, 200, i / 60, true)
  expect(ripples.waves).toHaveLength(2)
  expect(ripples.waves[0].x).toBeLessThan(48)
  expect(ripples.waves[1].x).toBe(48)
  for (let i = 61; i <= 180; i++)
    ripples.update(48 + Math.sin(i / 30), 0, 200, i / 60, true)
  expect(ripples.waves).toHaveLength(0)
})

test('rapid gestures fit the shader buffer and Select clears their history', () => {
  const ripples = new Ripples()
  for (let i = 0; i < 240; i++) {
    ripples.update(i * 10, 0, 200, i / 60, true)
    expect(ripples.waves.length).toBeLessThanOrEqual(6)
  }
  expect(ripples.waves.length).toBeGreaterThan(1)
  ripples.update(2400, 0, 200, 4, false)
  ripples.update(0, 0, 200, 4.01, true)
  expect(ripples.waves).toHaveLength(0)
})
