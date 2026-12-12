import { expect, test } from 'vitest'
import { LensSpring } from './lens-spring'

test('the lens stretches along travel, rebounds and settles at rest', () => {
  const lens = new LensSpring()
  for (let i = 0; i < 30; i++) lens.step(12, 0, 300)
  expect(lens.x).toBeGreaterThan(0.08)
  expect(lens.y).toBe(0)
  for (let i = 0; i < 10; i++) lens.step(0, 0, 300)
  expect(lens.x).toBeLessThan(0)
  for (let i = 0; i < 50; i++) lens.step(0, 0, 300)
  expect(lens.x).toBeCloseTo(0, 4)
})

test('reversals preserve the stretch axis and a quarter turn flips it', () => {
  const stretch = (x, y, scale) => {
    const lens = new LensSpring()
    lens.step(x, y, scale)
    return [lens.x, lens.y]
  }
  const diagonal = stretch(10, 10, 300)
  expect(diagonal[1]).toBeGreaterThan(0)
  expect(stretch(-20, -20, 600)).toEqual(diagonal)
  expect(stretch(-10, 10, 300)).toEqual([0, -diagonal[1]])
})
