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

test('crossing a border shares the lens smoothly even as the winner swaps', () => {
  const lens = new LensSpring()
  const a = { x: 10, y: 10 }
  const b = { x: 50, y: 40 }
  lens.approach({ x: 0, y: 0 }, 300)
  lens.approach({ x: 1.5, y: 0 }, 300)
  lens.transfer(a.x, a.y, a, b, 1.5)
  expect(lens.handoff).toBe(0)
  for (let i = 0; i < 30; i++) {
    lens.approach({ x: 1.5 * (i + 2), y: 0 }, 300)
    lens.transfer(30, 25, i % 2 ? a : b, i % 2 ? b : a, 1.5)
    expect(lens.handoff).toBeGreaterThan(lens.previousHandoff)
  }
  expect(lens.handoff).toBeGreaterThan(0.9)
  for (let i = 0; i < 40; i++) lens.transfer(b.x, b.y, b, a, 1.5)
  expect(lens.handoff).toBeCloseTo(0, 3)
})

test('missing, coincident and distant sites release the handoff', () => {
  const lens = new LensSpring()
  const a = { x: 0, y: 0 }
  const b = { x: 0, y: 60 }
  lens.approach({ x: 0, y: 0 }, 300)
  lens.approach({ x: 0, y: 2 }, 300)
  lens.transfer(0, 30, a, b, 1.5)
  for (const second of [null, a, b]) {
    lens.transfer(21, 30, a, second, 1.5)
    expect(lens.handoff).toBeLessThan(lens.previousHandoff)
    expect(lens.handoff).toBeGreaterThan(0)
  }
})

test('stopping between sites releases the extra zoom and jumps barely engage it', () => {
  const lens = new LensSpring()
  const a = { x: 0, y: 0 }
  const b = { x: 60, y: 0 }
  const move = (x) => {
    lens.approach({ x, y: 0 }, 300)
    lens.transfer(30, 0, a, b, 1.5)
  }
  move(300)
  move(28)
  expect(lens.handoff).toBeLessThan(0.001)
  move(30)
  expect(lens.handoff).toBeGreaterThan(0.15)
  for (let i = 0; i < 30; i++) move(30)
  expect(lens.handoff).toBeCloseTo(0, 3)
})

test('spaced pointer events inside a poster cannot pulse the whole lens', () => {
  const lens = new LensSpring()
  const a = { x: 0, y: 0 }
  const b = { x: 0, y: 60 }
  let peak = 0
  for (let i = 0; i < 96; i++) {
    const y = Math.round(15 * Math.sin(Math.floor(i / 4) * 0.44))
    lens.approach({ x: 0, y }, 325)
    lens.transfer(0, y, a, b, 1.5)
    peak = Math.max(peak, Math.abs(lens.leadY - lens.previousLeadY))
  }
  expect(peak).toBeLessThan(0.15)
  expect(lens.handoff).toBe(0)
})

test('moving inside a strongly focused poster leaves the lens settled', () => {
  const lens = new LensSpring()
  for (let i = 0; i < 30; i++) {
    lens.approach({ x: 10, y: 15 * Math.sin(i * 0.4) }, 325, 0.7)
    lens.transfer(0, 30, { x: 0, y: 0 }, { x: 0, y: 60 }, 1.5)
    expect([lens.leadY, lens.handoff]).toEqual([0, 0])
  }
})

function sweep(dx, dy) {
  const lens = new LensSpring()
  let x = 0
  let y = 0
  const advance = (vx, vy, steps) => {
    for (let i = 0; i < steps; i++) {
      x += vx
      y += vy
      lens.approach({ x, y }, 300)
      lens.step(vx, vy, 300)
    }
  }
  advance(dx, dy, 35)
  return { lens, advance }
}

test('a reversal briefly squeezes the previous stretch axis, then recovers', () => {
  const { lens, advance } = sweep(10, 0)
  const cruising = lens.x
  advance(-10, 0, 4)
  expect(lens.x).toBeLessThan(cruising / 2)
  expect(lens.y).toBe(0)
  advance(-10, 0, 30)
  expect(lens.x).toBeCloseTo(cruising, 3)
})

test('a diagonal stop releases sideways and settles without residual motion', () => {
  const { lens, advance } = sweep(7, 7)
  advance(0, 0, 7)
  expect(lens.x).toBe(0)
  expect(lens.y).toBeLessThan(-0.02)
  advance(0, 0, 50)
  expect(lens.y).toBeCloseTo(0, 4)
})

test('settled focus, selection and pointer jumps add no braking impulse', () => {
  for (const [pointer, weight] of [
    [{ x: 351, y: 0 }, 0.7],
    [null, 0],
    [{ x: 800, y: 0 }, 0],
  ]) {
    const { lens } = sweep(10, 0)
    const before = [lens.vx, lens.vy]
    lens.approach(pointer, 300, weight)
    expect([lens.vx, lens.vy]).toEqual(before)
  }
})

test('breathing changes the horizontal stretch gently and settles in Select', () => {
  const lens = new LensSpring()
  for (const offset of [-0.05, 0.05, 0]) {
    for (let i = 0; i < 60; i++) lens.step(0, 0, 300, offset)
    expect(lens.x).toBeCloseTo(offset * 0.32, 4)
    expect(lens.y).toBe(0)
    expect(lens.handoff).toBe(0)
  }
})

test('off-center crossings share zoom while gliding along the seam stays quiet', () => {
  const a = { x: 0, y: 0 }
  const b = { x: 60, y: 0 }
  const cross = (dx, dy, y) => {
    const lens = new LensSpring()
    for (let i = 0; i <= 12; i++) {
      const x = 30 + dx * (i - 6)
      lens.approach({ x, y: y + dy * (i - 6) }, 300)
      lens.transfer(x, y + dy * (i - 6), x < 30 ? a : b, x < 30 ? b : a, 1.5)
    }
    return lens.handoff
  }
  const corner = cross(1, 1, 25)
  expect(corner).toBeGreaterThan(0.2)
  expect(corner).toBeLessThan(cross(1, 1, 0))
  expect(cross(-1, 1, 25)).toBeCloseTo(corner, 6)
  expect(cross(0, 1, 0)).toBe(0)
  expect(cross(1, 1, 55)).toBe(0)
})

test('right-angle turns carry stretch through the matching diagonal', () => {
  for (const direction of [-1, 1]) {
    const { lens, advance } = sweep(10, 0)
    advance(0, 10 * direction, 3)
    expect(Math.abs(lens.x)).toBeLessThan(0.015)
    expect(lens.y * direction).toBeGreaterThan(0.02)
    advance(0, 10 * direction, 32)
    expect(lens.x).toBeLessThan(-0.075)
    expect(lens.y).toBeCloseTo(0, 3)
  }
})

test('a stop retains the sideways release and damps the second wobble', () => {
  const { lens, advance } = sweep(10, 0)
  advance(0, 0, 7)
  expect(lens.x).toBeLessThan(-0.02)
  advance(0, 0, 10)
  for (let i = 0; i < 24; i++) {
    expect(Math.abs(lens.x)).toBeLessThan(0.002)
    advance(0, 0, 1)
  }
})

test('continuous turns stay within the shader stretch limit', () => {
  for (const rate of [0.1, 0.15, 0.2]) {
    const { lens, advance } = sweep(15, 0)
    for (let i = 0; i < 180; i++) {
      advance(15 * Math.cos(rate * i), 15 * Math.sin(rate * i), 1)
      expect(Math.hypot(lens.x, lens.y)).toBeLessThan(0.14)
    }
  }
})
