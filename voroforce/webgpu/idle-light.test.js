import { expect, test } from 'vitest'
import { IdleLight } from './idle-light'

test('Preview waits for steady focus and then lights the surroundings gradually', () => {
  const light = new IdleLight()
  for (let i = 0; i < 90; i++) light.step(0, false, {})
  expect(light.intensity).toBe(0)
  light.step(0, false, {})
  expect(light.intensity).toBeGreaterThan(0)
  expect(light.intensity).toBeLessThan(0.001)
  const start = light.x
  for (let i = 0; i < 120; i++) light.step(0, false, {})
  expect(light.intensity).toBeGreaterThan(0.65)
  expect(light.x).not.toBe(start)
  expect(Math.hypot(light.x, light.y)).toBeCloseTo(1)
})

test.each([
  ['movement', 0, false, { speedScale: 0.02 }],
  ['press', 0, false, { down: true }],
  ['zoom', 0, false, { zoom: 1.1 }],
  ['focus change', 1, false, {}],
  ['Select', 0, true, {}],
  ['missing focus', undefined, false, {}],
])(
  '%s fades out idle light before another pause',
  (_, focus, selected, pointer) => {
    const light = new IdleLight()
    for (let i = 0; i < 240; i++) light.step(0, false, {})
    const peak = light.intensity
    light.step(focus, selected, pointer)
    expect(light.intensity).toBeLessThan(peak)
    expect(light.intensity).toBeGreaterThan(peak * 0.9)
    for (let i = 0; i < 12; i++) light.step(focus, selected, pointer)
    expect(light.intensity).toBe(0)
    for (let i = 0; i < 65; i++) light.step(0, false, {})
    expect(light.intensity).toBe(0)
  },
)
