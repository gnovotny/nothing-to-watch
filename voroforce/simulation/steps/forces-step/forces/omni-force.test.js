import { expect, test } from 'vitest'
import { selectForceSimulationStepConfig } from '../../../../../app/vf/config/simulation/force/select-force'
import { initSharedData } from '../../../../common/data/init-shared-data'
import { omniForce } from './omni-force'

function selectFixture(preset = 'minimal') {
  const cells = [440, 510].map((x, index) => ({
    index,
    x,
    y: 300,
    vx: 0,
    vy: 0,
    weight: 0,
  }))
  cells.selectedIndex = 0
  cells.focused = cells[0]
  const pointer = { x: 440, y: 300, speedScale: 0, indices: [0, 1] }
  const sharedData = {}
  let shift
  const force = omniForce().init({
    cells,
    pointer,
    sharedData,
    config: {
      ...selectForceSimulationStepConfig.forces,
      origin: {
        ...selectForceSimulationStepConfig.forces.origin,
        latticeScale: preset === 'depth' ? 10 : 3,
      },
    },
    globalConfig: {
      lattice: {
        cols: 2,
        rows: 1,
        cellWidth: 8,
        cellHeight: 12,
        latticeWidth: 16,
        latticeHeight: 12,
      },
      display: { renderer: { webgpu: true, preset } },
    },
    dimensions: { get: () => 1100 },
    gpu: {
      step(_, frame) {
        shift = [frame[8], frame[9]]
      },
    },
  })
  const step = () => {
    force(0.15, 0.8)
    return sharedData.centerForceX
  }
  for (let i = 0; i < 90; i++) step()
  return { cells, pointer, sharedData, step, shift: () => shift }
}

test('Depth Select eases fine mouse travel without moving the pick or drifting at rest', () => {
  const { pointer, step, shift } = selectFixture('depth')
  const move = (dx, dy, ticks) => {
    for (let i = 0; i < ticks; i++) {
      pointer.x += dx
      pointer.y += dy
      step()
    }
  }
  move(1, 0, 10)
  expect(shift()).toEqual([0, 0])
  pointer.trackingMouse = true
  move(1, 1, 20)
  expect(pointer.x).toBe(470)
  expect(pointer.y).toBe(320)
  expect(shift()[0]).toBeGreaterThan(12)
  expect(shift()[0]).toBeLessThan(16)
  expect(shift()[1]).toBe(shift()[0])
  const held = shift()
  expect(pointer.pinOffset.x).toBeCloseTo(held[0])
  move(0, 0, 90)
  expect(shift()).toEqual(held)
  move(-1, -1, 20)
  expect(shift()[0]).toBeCloseTo(0)
  move(4, 0, 60)
  expect(shift()[0]).toBeCloseTo(0)
  move(1, 0, 400)
  expect(shift()[0]).toBeLessThanOrEqual(0.064 * 1100)
  const limit = shift()[0]
  move(-1, 0, 1)
  expect(shift()[0]).toBeLessThan(limit - 0.5)
})

test('Minimal Select crosses a poster edge without snapping the lattice origin', () => {
  const { cells, pointer, sharedData, step } = selectFixture()
  pointer.speedScale = 0.02
  for (let x = 442; x <= 490; x += 2) {
    pointer.x = x
    step()
  }
  const before = sharedData.centerForceX
  cells.focused = cells[1]
  pointer.indices = [1, 0]
  pointer.x += 2
  expect(step() - before).toBeLessThan(6)
  for (let i = 0; i < 20; i++) step()
  expect(sharedData.centerForceX).toBeGreaterThan(490)
})

test('very slow focus changes ease into motion and come to rest', () => {
  const { cells, pointer, step } = selectFixture()
  let x = step()
  let velocity = 0
  let peak = 0
  let acceleration = 0
  pointer.speedScale = 0.0625
  for (let tick = 0; tick < 300; tick++) {
    if (tick === 80) {
      cells.focused = cells[1]
      pointer.indices = [1, 0]
    }
    if (tick < 160) pointer.x += 0.25
    else pointer.speedScale = 0
    const next = step()
    const dx = next - x
    peak = Math.max(peak, Math.abs(dx))
    acceleration = Math.max(acceleration, Math.abs(dx - velocity))
    velocity = dx
    x = next
  }
  expect(peak).toBeLessThan(0.8)
  expect(acceleration).toBeLessThan(0.2)
  expect(x).toBeGreaterThan(480)
  expect(Math.abs(velocity)).toBeLessThan(0.1)
})

test.each(['voronoi', 'mesh'])(
  '%s returns to Preview with a steady center and resumes breathing gradually',
  (geometry) => {
    const blueprint = omniForce()
    const cells = [{ index: 0, x: 300, y: 200, vx: 0, vy: 0, weight: 0 }]
    cells.focused = cells[0]
    const sharedData = {}
    const setup = (preview) =>
      blueprint.init({
        cells,
        sharedData,
        refreshLattice: !preview,
        pointer: { x: 300, y: 200, speedScale: 0, indices: [0] },
        globalConfig: {
          display: { renderer: { webgpu: true, preset: 'minimal', geometry } },
          lattice: {
            cols: 1,
            rows: 1,
            cellWidth: 10,
            cellHeight: 15,
            latticeWidth: 10,
            latticeHeight: 15,
          },
        },
        dimensions: { get: () => 900 },
        config: { breathing: { enabled: preview }, smoothPrimaryCell: preview },
        gpu: { step() {} },
      })
    setup(false)(0.15, 0.8)
    expect(sharedData.breathOffset).toBe(0)
    const strength = sharedData.centerForceStrengthMod
    cells[0].x += 20
    const force = setup(true)
    force(0.15, 0.9)
    expect(sharedData.centerForceX).toBeCloseTo(300, 0)
    expect(sharedData.centerForceStrengthMod).toBe(strength)
    expect(Math.abs(sharedData.breathOffset)).toBe(0)
    for (let i = 0; i < 40; i++) force(0.15, 0.9)
    expect(sharedData.centerForceStrengthMod).toBeLessThan(strength)
    expect(Math.abs(sharedData.breathOffset)).toBeGreaterThan(0)
  },
)

test('Preview yields locally after a stop and keeps its grid through Select', () => {
  const blueprint = omniForce()
  const cells = [300, 340].map((ix, index) => ({
    index,
    ix,
    iy: 200,
    x: 300,
    y: 200,
    vx: 0,
    vy: 0,
    weight: 0,
  }))
  cells.focused = cells[0]
  const pointer = { x: 300, y: 200, speedScale: 0, indices: [0] }
  let shift
  const setup = (preview, refreshLattice = false) =>
    blueprint.init({
      cells,
      pointer,
      refreshLattice,
      sharedData: {},
      config: { smoothPrimaryCell: preview, manageWeights: true },
      globalConfig: {
        display: { renderer: { webgpu: true, preset: 'depth' } },
        lattice: {
          cols: 2,
          rows: 1,
          cellWidth: 8,
          cellHeight: 12,
          latticeWidth: 16,
          latticeHeight: 12,
        },
      },
      dimensions: { get: () => 1000 },
      gpu: {
        step(_, frame) {
          shift = frame[8]
        },
      },
    })
  let step = setup(true, true)
  const ticks = (n) => {
    for (let i = 0; i < n; i++) step(0.15, 0.7)
  }
  ticks(10)
  expect(shift).toBe(0)
  cells.focused = cells[1]
  pointer.indices = [1]
  pointer.speedScale = 0.5
  ticks(20)
  expect(shift).toBe(0)
  pointer.speedScale = 0
  ticks(5)
  expect(shift).toBeLessThan(0)
  expect(shift).toBeGreaterThan(-16)
  ticks(55)
  expect(shift).toBeGreaterThanOrEqual(-32)
  expect(shift).toBeLessThan(-24)
  expect(cells[1].weight).toBeGreaterThan(0.9)
  const held = shift
  cells[1].x += 2
  ticks(30)
  expect(shift).toBe(held)
  step = setup(false)
  ticks(30)
  expect(shift).toBe(held)
  step = setup(true)
  pointer.speedScale = 0.6
  ticks(100)
  expect(shift).toBe(0)
  step = setup(true, true)
  ticks(1)
  expect(shift).toBe(0)
})

test('Mesh carries the grid only during fine mouse tracking and releases on a sweep', () => {
  const cells = [{ index: 0, x: 300, y: 200, vx: 0, vy: 0, weight: 0 }]
  cells.focused = cells[0]
  const { sharedData, sharedPointer: pointer } = initSharedData({})
  Object.assign(pointer, {
    x: 300,
    y: 200,
    speedScale: 0.1,
    indices: [0],
    trackingMouse: false,
  })
  let shift
  const step = omniForce().init({
    cells,
    pointer,
    sharedData,
    config: { smoothPrimaryCell: true },
    globalConfig: {
      display: {
        renderer: { webgpu: true, preset: 'minimal', geometry: 'mesh' },
      },
      lattice: {
        cols: 1,
        rows: 1,
        cellWidth: 8,
        cellHeight: 12,
        latticeWidth: 8,
        latticeHeight: 12,
      },
    },
    dimensions: { get: () => 1000 },
    gpu: {
      step(_, frame) {
        shift = frame[8]
      },
    },
  })
  const move = (dx, ticks) => {
    for (let tick = 0; tick < ticks; tick++) {
      pointer.x += dx
      step(0.15, 0.7)
    }
  }
  move(1, 10)
  expect(shift).toBe(0)
  pointer.trackingMouse = true
  move(1, 10)
  expect(shift).toBeGreaterThan(3)
  expect(shift).toBeLessThan(4)
  move(1, 500)
  expect(shift).toBeCloseTo(32, 0)
  const held = shift
  pointer.speedScale = 0
  move(0, 30)
  expect(shift).toBe(held)
  pointer.speedScale = 1
  move(-10, 100)
  expect(shift).toBe(0)
})

test('speed carried across zoom modes saturates at the new speed limit', () => {
  const capped = selectFixture()
  const carried = selectFixture()
  capped.pointer.speedScale = 1
  carried.pointer.speedScale = 2.5
  for (let i = 0; i < 20; i++) {
    capped.step()
    carried.step()
    expect(carried.cells.focused.weight).toBe(capped.cells.focused.weight)
  }
})
