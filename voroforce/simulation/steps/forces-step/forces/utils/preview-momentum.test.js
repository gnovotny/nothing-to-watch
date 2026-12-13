import { expect, test } from 'vitest'
import { PreviewMomentum } from './preview-momentum'

test.each([
  [0, 0],
  [0, 10],
  [-10, 0],
])('carry a rightward sweep into (%i, %i), then settle', (dx, dy) => {
  const m = new PreviewMomentum()
  for (let i = 0; i < 40; i++) m.step(10, 0, 10)
  expect(m.x).toBe(0)
  m.step(dx, dy, 10)
  expect(m.x).toBeGreaterThan(0)
  expect(m.y).toBe(0)
  let peak = 0
  for (let i = 0; i < 60; i++) {
    m.step(dx, dy, 10)
    peak = Math.max(peak, Math.hypot(m.x, m.y))
  }
  expect(peak).toBeGreaterThan(0.035)
  expect(peak).toBeLessThan(0.1)
  expect([m.x, m.y]).toEqual([0, 0])
})

test('fine corrections stay quiet and a position jump clears momentum', () => {
  const m = new PreviewMomentum()
  for (let i = 0; i < 24; i++) m.step(0, 1, 10)
  m.step(0, -1, 10)
  expect(m.y).toBe(0)
  for (let i = 0; i < 24; i++) m.step(0, -8, 10)
  m.step(0, 0, 10)
  expect(m.y).toBeLessThan(0)
  m.step(100, 0, 10)
  m.step(0, 0, 10)
  expect([m.x, m.y]).toEqual([0, 0])
})
