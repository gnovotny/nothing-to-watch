import { expect, test } from 'vitest'
import { selectForceSimulationStepConfig } from '../../../../../app/vf/config/simulation/force/select-force'
import { omniForce } from './omni-force'

test('Minimal Select crosses a poster edge without snapping the lattice origin', () => {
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
  const force = omniForce().init({
    cells,
    pointer,
    sharedData,
    config: selectForceSimulationStepConfig.forces,
    globalConfig: {
      lattice: {
        cols: 2,
        rows: 1,
        cellWidth: 8,
        cellHeight: 12,
        latticeWidth: 16,
        latticeHeight: 12,
      },
      display: { renderer: { webgpu: true, preset: 'minimal' } },
    },
    dimensions: { get: () => 1100 },
    gpu: { step() {} },
  })
  const step = () => {
    force(0.15, 0.8)
    return sharedData.centerForceX
  }
  for (let i = 0; i < 90; i++) step()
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
