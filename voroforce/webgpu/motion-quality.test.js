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
