import { expect, test } from 'vitest'
import { SelectionMotion } from './selection-motion'

test.each([false, true])(
  'starting or resizing with selected=%s has no transition',
  (selected) => {
    const motion = new SelectionMotion(selected)
    motion.step(selected)
    expect([motion.lift, motion.innerDrag, motion.outerDrag]).toEqual([0, 0, 0])
  },
)

test('the center leads on entry and the outer rows return first', () => {
  const motion = new SelectionMotion(false)
  motion.step(true)
  expect(motion.lift).toBeGreaterThan(0)
  expect(motion.innerDrag).toBeLessThan(motion.outerDrag)
  for (let i = 0; i < 10; i++) motion.step(true)
  expect(motion.lift).toBeGreaterThan(0.03)
  expect(motion.innerDrag).toBeLessThan(0.1)
  expect(motion.outerDrag).toBeGreaterThan(0.35)
  for (let i = 0; i < 200; i++) motion.step(true)
  expect([motion.lift, motion.innerDrag, motion.outerDrag]).toEqual([0, 0, 0])
  motion.step(false)
  expect(motion.innerDrag).toBeGreaterThan(motion.outerDrag)
  expect(motion.lift).toBe(0)
})

test('rapid reversals release the current lift without stacking more zoom', () => {
  const motion = new SelectionMotion(false)
  for (let i = 0; i < 100; i++) {
    const last = motion.lift
    motion.step(i % 12 < 6)
    expect(Math.abs(motion.lift - last)).toBeLessThan(0.015)
    expect(motion.lift).toBeLessThan(0.05)
  }
  for (let i = 0; i < 120; i++) motion.step(false)
  expect([motion.lift, motion.innerDrag, motion.outerDrag]).toEqual([0, 0, 0])
})
