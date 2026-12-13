import { afterEach, expect, test, vi } from 'vitest'
import { ManualTicker } from './manual-ticker'

afterEach(() => vi.unstubAllGlobals())

test.each([60, 120, 144])(
  'limits drawing to 30 fps at %i Hz and resumes on the next frame',
  (hz) => {
    const frames = []
    vi.stubGlobal('requestAnimationFrame', (callback) => frames.push(callback))
    const ticker = new ManualTicker()
    const deltas = []
    ticker.listen('tick', (event) => {
      deltas.push(event.delta)
      ticker.next()
      ticker.next()
    })
    ticker.start()
    ticker.fpsLimit = 30
    for (let i = 0; i <= hz; i++) {
      expect(frames).toHaveLength(1)
      frames.shift()(Math.round((i * 10000) / hz) / 10)
    }
    expect(deltas).toHaveLength(31)
    expect(deltas.slice(1).reduce((sum, delta) => sum + delta, 0)).toBeCloseTo(
      1000,
    )
    ticker.fpsLimit = 0
    frames.shift()(1000 + 1000 / hz)
    expect(deltas).toHaveLength(32)
    expect(deltas.at(-1)).toBeCloseTo(1000 / hz)
    ticker.stop()
    frames.shift()(1040)
    expect(frames).toHaveLength(0)
  },
)
