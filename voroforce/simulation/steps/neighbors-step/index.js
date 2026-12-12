// The first two entries per cell point to its contiguous list of neighbors.
// Generate each ring in row-major order, including padding in the last row,
// to match the shader's grid lookup.
export function updateNeighbors(store) {
  const config = store.get('config')
  const { rows, cols, numCells } = config.lattice
  const levels = config.simulation.steps.neighbors?.levels ?? 1
  const neighbors = store.get('sharedCellNeighbors')
  let cursor = numCells * 2

  if (numCells > rows * cols) throw new Error('Invalid lattice dimensions')

  for (let i = 0; i < numCells; i++) {
    const start = cursor
    const row = Math.floor(i / cols)
    const col = i % cols
    for (let r = 1; r <= levels; r++) {
      const left = col - r
      const right = col + r
      for (
        let y = Math.max(0, row - r);
        y <= Math.min(rows - 1, row + r);
        y++
      ) {
        const offset = y * cols
        if (y === row - r || y === row + r) {
          for (let x = Math.max(0, left); x <= Math.min(cols - 1, right); x++) {
            neighbors[cursor++] = offset + x
          }
        } else {
          if (left >= 0) neighbors[cursor++] = offset + left
          if (right < cols) neighbors[cursor++] = offset + right
        }
      }
    }
    neighbors[i * 2] = start
    neighbors[i * 2 + 1] = cursor - start
  }
}
