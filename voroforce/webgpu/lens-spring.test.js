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

test('the leading side follows pointer motion and releases after a stop', () => {
  const lens = new LensSpring()
  for (let i = 0; i < 12; i++) lens.approach({ x: 5 * i, y: 10 }, 300)
  expect(lens.leadX).toBeGreaterThan(0.8)
  expect(lens.leadY).toBe(0)
  for (let i = 1; i <= 5; i++) lens.approach({ x: 55 - 5 * i, y: 10 }, 300)
  expect(lens.leadX).toBeLessThan(-0.5)
  for (let i = 0; i < 25; i++) lens.approach({ x: 30, y: 10 }, 300)
  expect(lens.leadX).toBeCloseTo(0, 3)
})

test('reattaching across the screen does not stretch the lens', () => {
  const lens = new LensSpring()
  lens.approach({ x: 20, y: 400 }, 300)
  lens.approach(null, 300)
  lens.approach({ x: 800, y: 10 }, 300)
  expect([lens.leadX, lens.leadY]).toEqual([0, 0])
})
