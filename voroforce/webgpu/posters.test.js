import { expect, test } from 'vitest'
import { Posters } from './posters'

test('Depth limits only large startup requests to the focus and its neighbors', () => {
  // Four posters per layer. The center wraps around to layer zero.
  const cells = [0, 4, 8, 12, 128, 20, 24, 28, 32].map((id) => ({ id }))
  cells.focusedIndex = 4
  cells.focused = cells[4]
  const posters = Object.assign(Object.create(Posters.prototype), {
    depth: true,
    cells,
    config: { lattice: { cols: 3 } },
    high: { cols: 2, rows: 2, layers: 32 },
    detailIds: new Int32Array(5),
    pageSize: 32,
  })
  const burst = [0, 1, 2, 3, 4, 5, 6, 7, 8]
  expect(posters.startupLayers(burst, 13)).toEqual([0, 1, 3, 5, 7])
  expect(posters.startupLayers([2, 8], 13)).toEqual([2, 8])
  // At 4K the initial expansion still exposes distant layers after frame 30.
  expect(posters.startupLayers(burst, 31)).toEqual([0, 1, 3, 5, 7])
  expect(posters.startupLayers(burst, 61)).toEqual(burst)
  cells.focused = undefined
  expect(posters.startupLayers(burst, 13)).toEqual([])
  posters.depth = false
  expect(posters.startupLayers(burst, 13)).toEqual(burst)
})
