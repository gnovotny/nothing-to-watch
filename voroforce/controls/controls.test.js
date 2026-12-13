import { expect, test } from 'vitest'
import Controls from './controls'

function follower(ease, maxSpeed) {
  const c = Object.assign(Object.create(Controls.prototype), {
    options: {
      ease,
      maxSpeed,
      easePinned: 0.15,
      maxSpeedPinned: maxSpeed,
      trackingEase: 0.3,
    },
    pointer: {},
    speed: { x: 0, y: 0, total: 0 },
    lastPosition: { x: 0, y: 0 },
  })
  const move = (x, y = 0) => {
    c.lastPosition = c.calcMainPosition({ x, y })
    return c.lastPosition.x
  }
  return { c, move }
}

test.each([
  [0.15, 10],
  [0.1, 4],
])(
  'tracking at ease %s closes the gap and reverses without overshooting',
  (ease, maxSpeed) => {
    const { move } = follower(ease, maxSpeed)
    for (let i = 1; i <= 60; i++) move(2 * i)
    const end = move(122)
    expect(122 - end).toBeLessThan(7)
    const turn = [move(120), move(118), move(116), move(114)]
    expect(turn[3]).toBeLessThan(turn[2])
    for (let i = 0; i < 60; i++) expect(move(114)).toBeGreaterThanOrEqual(114)
    expect(move(114)).toBe(114)
  },
)

test('tracking preserves small adjustments, diagonal speed limits and pinned motion', () => {
  const { c, move } = follower(0.1, 4)
  expect(move(2)).toBeCloseTo(0.2)
  move(100, 100)
  expect(c.speed.total).toBe(4)
  const x = c.lastPosition.x
  c.pinnedPosition = { x: x + 10, y: c.lastPosition.y }
  expect(move(x + 10, c.lastPosition.y) - x).toBeCloseTo(1.5)
})

test('hover protection fades with speed and leaves deliberate navigation alone', () => {
  const { c } = follower(0.15, 10)
  c.options.focusMargin = 2
  c.avgSpeedTotal = 0
  expect(c.hoverMargin()).toBe(2)
  c.speed.total = 1.5
  expect(c.hoverMargin()).toBeGreaterThan(0)
  expect(c.hoverMargin()).toBeLessThan(2)
  c.speed.total = 3
  expect(c.hoverMargin()).toBe(0)
  c.speed.total = 0
  c.pinnedPosition = { x: 1, y: 1 }
  expect(c.hoverMargin()).toBe(0)
})
