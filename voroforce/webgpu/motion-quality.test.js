import { expect, test } from 'vitest'
import { MotionQuality } from './motion-quality'

const native = { width: 3840, height: 2160 }
const reduced = { width: 2560, height: 1440 }
const compact = { width: 2288, height: 1448 }

test('a fast callback cannot promote a frame whose projected GPU cost is too high', () => {
  const uniform = new MotionQuality([native, reduced])
  const peripheral = new MotionQuality([native, compact])
  for (let i = 0; i < 8; i++) {
    uniform.sample(6, 4.2)
    peripheral.sample(6, 4.2)
  }
  expect(uniform.frame).toBe(native)
  expect(peripheral.frame).toBe(compact)
})

test('GPU headroom allows an upgrade despite moderate callback delays', () => {
  const quality = new MotionQuality([native, compact])
  for (let i = 0; i < 7; i++) quality.sample(11, 3)
  expect(quality.frame).toBe(compact)
  quality.sample(11, 3)
  expect(quality.frame).toBe(native)
})

test('sustained GPU load or late delivery reduces resolution', () => {
  for (const [elapsed, gpu] of [
    [14, 13],
    [24, 4],
  ]) {
    const quality = new MotionQuality([native, reduced, compact])
    quality.sample(elapsed, gpu)
    quality.sample(elapsed, gpu)
    expect(quality.frame).toBe(reduced)
    quality.sample(elapsed, gpu)
    expect(quality.frame).toBe(compact)
  }
})

test('missing or invalid timestamps retain completion-time decisions', () => {
  for (const gpu of [undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const quality = new MotionQuality([native, reduced])
    for (let i = 0; i < 8; i++) quality.sample(9, gpu)
    expect(quality.frame).toBe(reduced)
    for (let i = 0; i < 8; i++) quality.sample(6, gpu)
    expect(quality.frame).toBe(native)
  }
})

test('native estimates exclude the measured upscale but still count it for overload', () => {
  const quality = new MotionQuality([
    native,
    reduced,
    { width: 1920, height: 1080 },
  ])
  // 5.4 ms would project to 12.15 ms. Only 4.2 ms scales up, to 9.45 ms.
  for (let i = 0; i < 7; i++) quality.sample(8, 5.4, 1.2)
  expect(quality.frame).toBe(reduced)
  quality.sample(8, 5.4, 1.2)
  expect(quality.frame).toBe(native)
  quality.level = 1
  for (let i = 0; i < 3; i++) quality.sample(14, 13, 1.2)
  expect(quality.level).toBe(2)
})

test('an upgrade between reduced levels retains one full canvas upscale', () => {
  const quality = new MotionQuality([
    native,
    reduced,
    { width: 1920, height: 1080 },
  ])
  quality.level = 2
  // 5.2 * 16/9 fits the budget only if the 1 ms upscale is forgotten.
  for (let i = 0; i < 8; i++) quality.sample(8, 6.2, 1)
  expect(quality.level).toBe(2)
  for (let i = 0; i < 8; i++) quality.sample(8, 5.9, 1)
  expect(quality.level).toBe(1)
})

test('invalid upscale measurements keep the conservative projection', () => {
  for (const fixed of [0, -1, 5, 6, Number.NaN, Number.POSITIVE_INFINITY]) {
    const quality = new MotionQuality([native, reduced])
    for (let i = 0; i < 8; i++) quality.sample(8, 5, fixed)
    expect(quality.frame).toBe(reduced)
  }
})
