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

function desktopControls() {
  const controls = Object.assign(Object.create(Controls.prototype), {
    config: {
      freezeOnShake: { enabled: true },
      freezeOnJolt: { enabled: true },
    },
    pointer: { x: 300, y: 200 },
    cells: { focusedIndex: 0, focused: { index: 0, x: 300, y: 200 } },
    bounds: [0, 0, 1200, 800],
    container: { style: {} },
    display: { getPositionCellIndices: async () => [0, 1, 2, 3] },
    dispatchEvent() {},
  })
  controls.handleConfig()
  controls.reset()
  const move = (x, y = 200) => {
    controls.onPointerMove({ clientX: x, clientY: y })
    controls.handleUpdate()
  }
  for (let i = 0; i < 12; i++) move(300)
  return { controls, move }
}

test('steady sweeps and minor sideways jitter do not detach the pointer', () => {
  for (const step of [7, 20, 40]) {
    const { controls, move } = desktopControls()
    for (let i = 1; i <= 8; i++) move(300 + step * i, 200 + (i % 2))
    expect(controls.isDetached()).toBeFalsy()
  }
})

test('a sharp jolt and deliberate shakes on either axis still freeze', async () => {
  for (const axis of ['jolt', 'x', 'y']) {
    const { controls, move } = desktopControls()
    if (axis === 'jolt') move(420)
    else
      for (const d of [8, 0, 8, 0, 8, 0])
        move(300 + (axis === 'x' ? d : 0), 200 + (axis === 'y' ? d : 0))
    await Promise.resolve()
    expect(controls.isFrozen(), axis).toBeTruthy()
    controls.handlePointerOut()
    move(720)
    expect(controls.isFrozen(), axis).toBeTruthy()
    for (let i = 0; i < 10; i++) controls.handleUpdate()
    move(300)
    await Promise.resolve()
    expect(controls.isFrozen(), axis).toBeFalsy()
  }
})

test('an ordinary exit stays detached until re-entry, then eases toward the cursor', async () => {
  for (const selectedIndex of [undefined, 0]) {
    const { controls, move } = desktopControls()
    controls.cells.selectedIndex = selectedIndex
    controls.handlePointerOut()
    controls.handleUpdate()
    await Promise.resolve()
    expect(controls.isDetached()).toBeTruthy()
    move(700)
    expect(controls.isDetached()).toBeFalsy()
    expect(controls.pointer.x).toBeGreaterThan(300)
    expect(controls.pointer.x).toBeLessThan(304)
    for (let i = 0; i < 8; i++) move(700)
    expect(controls.speed.total).toBe(controls.options.maxSpeed)
  }
})

test('a short flick freezes after one sample unless a click interrupts it', () => {
  for (const click of [false, true]) {
    const { controls, move } = desktopControls()
    move(340)
    expect(controls.isFrozen()).toBeFalsy()
    if (click) {
      controls.onPointerDown({ clientX: 340, clientY: 200 })
      controls.onPointerUp()
    }
    controls.handleUpdate()
    expect(!!controls.isFrozen()).toBe(!click)
  }
})

test('a click keeps the pressed poster when the border moves before release', async () => {
  const { controls } = desktopControls()
  controls.options.focusMargin = 2
  let winner = 0
  controls.display.getPositionCellIndices = async () => [
    winner,
    1 - winner,
    2,
    3,
  ]
  controls.onPointerDown({ clientX: 300, clientY: 200, button: 0 })
  winner = 1
  controls.onPointerUp()
  controls.onPointerClick({ clientX: 301, clientY: 200 })
  await Promise.resolve()
  expect(controls.cells.selectedIndex).toBe(0)
})

test('dragging from a neighbor never clicks it, even when returning to the press point', async () => {
  const { controls } = desktopControls()
  controls.options.focusMargin = 2
  controls.rawPosition.index = 1
  const point = { clientX: 300, clientY: 200, button: 0 }
  controls.onPointerDown(point)
  controls.onPointerMove({ clientX: 340, clientY: 200 })
  controls.onPointerMove(point)
  controls.onPointerUp()
  controls.onPointerClick(point)
  await Promise.resolve()
  expect(controls.cells.selectedIndex).toBeUndefined()
})

test('leaving mid-press cancels the browser click without losing the next one', async () => {
  const { controls } = desktopControls()
  controls.options.focusMargin = 2
  const point = { clientX: 300, clientY: 200, button: 0 }
  controls.onPointerDown(point)
  controls.handlePointerOut()
  controls.onPointerMove(point)
  controls.onPointerUp()
  controls.onPointerClick(point)
  await Promise.resolve()
  expect(controls.cells.selectedIndex).toBeUndefined()
  controls.onPointerDown(point)
  controls.onPointerUp()
  controls.onPointerClick(point)
  await Promise.resolve()
  expect(controls.cells.selectedIndex).toBe(0)
})

test('wheel zoom eases by elapsed time, reverses and respects browser gestures', () => {
  const { controls: c } = desktopControls()
  c.onWheel({ deltaY: -100, ctrlKey: true })
  c.onWheel({ deltaY: -10, deltaX: 80 })
  expect(c.wheelFrame).toBeUndefined()
  c.onWheel({ deltaY: -5, deltaMode: 1 })
  c.onWheel({ deltaY: -20 })
  expect(c.zoom).toBeCloseTo(1.1)
  const start = c.wheelFrame
  c.advanceWheelZoom(start + 16)
  c.advanceWheelZoom(start + 32)
  expect(c.pointer.zoom).toBeCloseTo(1.1 - 0.1 / Math.E, 5)
  c.onWheel({ deltaY: 100 })
  c.advanceWheelZoom(start + 48)
  expect(c.pointer.zoom).toBeLessThan(1.06)
  c.advanceWheelZoom(start + 200)
  expect(c.pointer.zoom).toBe(1)
  expect(c.wheelFrame).toBeUndefined()
})

test('a reversal or leaving cancels an unfinished zoom into Select', () => {
  const { controls: c } = desktopControls()
  c.pointer.index = 0
  c.onWheel({ deltaY: -600 })
  c.advanceWheelZoom(c.wheelFrame + 32)
  expect(c.hasSelection()).toBe(false)
  c.onWheel({ deltaY: 100 })
  c.advanceWheelZoom(c.wheelFrame + 200)
  expect(c.pointer.zoom).toBeCloseTo(1.4)
  expect(c.hasSelection()).toBe(false)
  c.onWheel({ deltaY: -200 })
  c.handlePointerOut()
  expect(c.wheelFrame).toBeUndefined()
  expect(c.zoom).toBe(c.pointer.zoom)
})

test('Select ignores rebound and accumulates small outward steps only in one gesture', () => {
  const { controls: c } = desktopControls()
  c.pointer.index = 0
  c.onWheel({ deltaY: -500 })
  c.advanceWheelZoom(c.wheelFrame + 200)
  expect(c.cells.selectedIndex).toBe(0)
  c.options.zoomMax = 1.01
  c.onWheel({ deltaY: -80, timeStamp: 10 })
  c.onWheel({ deltaY: 15, timeStamp: 20 })
  c.onWheel({ deltaY: 25, timeStamp: 400 })
  c.onWheel({ deltaY: 14, timeStamp: 415 })
  expect(c.cells.selectedIndex).toBe(0)
  c.onWheel({ deltaY: 1, timeStamp: 430 })
  expect(c.hasSelection()).toBe(false)
  expect(c.pointer.zoom).toBe(1)
})

function keyboardControls() {
  const { controls: c } = desktopControls()
  c.globalConfig = { lattice: { enabled: true, cols: 4, rows: 2 } }
  for (let i = 0; i < 8; i++) {
    c.cells[i] = {
      index: i,
      row: Math.floor(i / 4),
      col: i % 4,
      x: 300 + (i % 4) * 50,
      y: i < 4 ? 200 : 250,
    }
  }
  c.cells.focused = c.cells[0]
  const key = (code, timeStamp = 0, repeat = false) =>
    c.onKeyDown({ code, timeStamp, repeat, preventDefault() {} })
  return { c, key }
}

test('arrow taps compose and reverse before focus arrives, even in Select', () => {
  const { c, key } = keyboardControls()
  key('ArrowRight')
  key('ArrowRight')
  expect(c.pinnedPosition.index).toBe(2)
  key('ArrowLeft')
  key('Enter')
  key('Enter', 20, true)
  expect(c.cells.selectedIndex).toBe(1)
  key('ArrowDown')
  key('ArrowDown')
  expect(c.cells.selectedIndex).toBe(5)
  key('ArrowUp')
  key('ArrowLeft')
  expect(c.cells.selectedIndex).toBe(0)
})

test('repeats wait for both arrival and a minimum interval', () => {
  const { c, key } = keyboardControls()
  key('ArrowRight')
  key('ArrowRight', 300, true)
  expect(c.pinnedPosition.index).toBe(1)
  c.cells.focusedIndex = 1
  key('ArrowRight', 350, true)
  expect(c.pinnedPosition.index).toBe(2)
  c.cells.focusedIndex = 2
  key('ArrowRight', 380, true)
  expect(c.pinnedPosition.index).toBe(2)
  key('ArrowRight', 510, true)
  expect(c.pinnedPosition.index).toBe(3)
})

test('a moving border cannot steal keyboard focus after arrival', async () => {
  const { c, key } = keyboardControls()
  await Promise.resolve()
  key('ArrowRight')
  c.cells.focusedIndex = 1
  c.handleUpdate()
  await Promise.resolve()
  expect(c.cells.focusedIndex).toBe(1)
  c.unpinPointer()
  c.handleUpdate()
  await Promise.resolve()
  expect(c.cells.focusedIndex).toBe(0)
})

function touches(...xs) {
  return {
    touches: xs.map((clientX) => ({ clientX, clientY: 200 })),
    preventDefault() {},
  }
}

function lift(x, ...remaining) {
  return { ...touches(...remaining), changedTouches: touches(x).touches }
}

test('a small finger wobble taps the original poster, but returning after a drag never taps', async () => {
  const { controls: c } = desktopControls()
  c.options.focusMargin = 2
  let index = 0
  c.display.getPositionCellIndices = async () => [index]
  c.onTouchStart(touches(300))
  c.onTouchMove(touches(340))
  expect(c.rawPosition.x).toBe(340)
  c.onTouchMove(touches(300))
  c.onTouchEnd(lift(300))
  await Promise.resolve()
  expect(c.hasSelection()).toBe(false)
  c.onTouchStart(touches(300))
  index = 1
  c.onTouchMove(touches(307))
  expect(c.rawPosition.x).toBe(300)
  c.onTouchEnd(lift(307))
  await Promise.resolve()
  expect(c.cells.selectedIndex).toBe(0)
})

test('touch picks the first contact even without mouse hover protection', async () => {
  const { controls: c } = desktopControls()
  let index = 0
  c.display.getPositionCellIndices = async () => [index]
  c.onTouchStart(touches(300))
  index = 1
  c.onTouchEnd(lift(305))
  await Promise.resolve()
  expect(c.cells.selectedIndex).toBe(0)
})

test.each(['lift', 'cancel', 'restart'])(
  'a delayed midpoint pick after pinch %s respects gesture ownership',
  async (end) => {
    const { controls: c } = desktopControls()
    c.cells[1] = { index: 1, x: 500, y: 200 }
    let resolve
    const pending = new Promise((done) => {
      resolve = done
    })
    c.display.getPositionCellIndices = ({ x }) =>
      x === 500 ? pending : Promise.resolve([0])
    c.onTouchStart(touches(400, 600))
    c.onTouchMove(touches(380, 700))
    if (end === 'cancel') c.handlePointerOut()
    else c.onTouchEnd(lift(380))
    if (end === 'restart') c.onTouchStart(touches(300))
    resolve([1])
    await Promise.resolve()
    expect(c.cells.selectedIndex).toBe(end === 'lift' ? 1 : undefined)
    if (end === 'lift') expect(c.pinnedPosition).toBe(c.cells[1])
  },
)

test('pinch zoom follows total span and the last finger cannot drag or tap', async () => {
  const { controls: c } = desktopControls()
  c.onTouchStart(touches(200))
  c.onTouchStart(touches(200, 400))
  c.onTouchMove(touches(190, 410))
  c.onTouchMove(touches(180, 420))
  expect(c.pointer.zoom).toBeCloseTo(1.34)
  c.onTouchMove(touches(200, 400))
  expect(c.pointer.zoom).toBe(1)
  c.onTouchEnd(lift(400, 200))
  c.onTouchMove(touches(100))
  expect(c.isTouching).toBe(true)
  expect(c.rawPosition.x).toBe(300)
  c.onTouchEnd(lift(100))
  await Promise.resolve()
  expect(c.isTouching).toBe(false)
  expect(c.hasSelection()).toBe(false)
})

test('one pinch switches modes only once and slight inward jitter keeps Select', async () => {
  const { controls: c } = desktopControls()
  c.pointer.index = 0
  c.onTouchStart(touches(200, 400))
  c.onTouchMove(touches(150, 450))
  await Promise.resolve()
  expect(c.hasSelection()).toBe(true)
  c.onTouchMove(touches(250, 350))
  c.onTouchEnd(lift(250))
  expect(c.hasSelection()).toBe(true)
  c.onTouchStart(touches(200, 400))
  c.onTouchMove(touches(205, 395))
  expect(c.hasSelection()).toBe(true)
  c.onTouchMove(touches(220, 380))
  expect(c.hasSelection()).toBe(false)
  c.onTouchMove(touches(150, 450))
  expect(c.hasSelection()).toBe(false)
})

test.each([0, 2])(
  'frozen Preview navigates before selecting with hover margin %i',
  async (margin) => {
    const { controls: c, move } = desktopControls()
    c.options.focusMargin = margin
    c.cells[1] = { index: 1, x: 580, y: 200 }
    c.pointer.index = 0
    c.freezePointer()
    move(580)
    await Promise.resolve()
    c.display.getPositionCellIndices = async () => [1, 0, 2, 3]
    const point = { clientX: 580, clientY: 200, button: 0 }
    const click = async () => {
      c.onPointerDown(point)
      c.onPointerUp()
      c.onPointerClick(point)
      await Promise.resolve()
    }
    expect(c.isFrozen()).toBeTruthy()
    await click()
    expect(c.hasSelection()).toBe(false)
    expect(c.pinnedPosition).toBe(c.cells[1])
    c.handleUpdate()
    expect(c.pointer.x).toBeGreaterThan(300)
    await Promise.resolve()
    c.cells.focusedIndex = 1
    c.cells.focused = c.cells[1]
    c.avgSpeedTotal = 0
    c.freezePointer()
    await click()
    expect(c.cells.selectedIndex).toBe(1)
  },
)
