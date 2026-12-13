import { expect, test } from 'vitest'
import { VOROFORCE_MODE as Mode, VOROFORCE_PRESET as Preset } from '../consts'
import {
  type ConfigUniform,
  type ConfigUniforms,
  handleTransitioningUniforms,
  updateUniformsByMode,
} from './uniforms'

function lens(preset: Preset) {
  const depth = preset === Preset.depth
  const key = 'fCenterForceBulgeStrength'
  const u: ConfigUniform = {
    value: depth ? 1 : 0.75,
    transition: true,
    modes: {
      [Mode.preview]: { value: depth ? 1 : 0.75 },
      [Mode.select]: { value: depth ? 0.5 : 1.5 },
      [Mode.intro]: { value: 0 },
      default: { value: 0 },
    },
  }
  const uniforms: ConfigUniforms = new Map([[key, u]])
  const active: ConfigUniforms = new Map()
  let start = 0
  const change = (mode: Mode) => {
    updateUniformsByMode(uniforms, mode, active, preset)
    start = u.motion?.time ?? 0
  }
  const tick = (ms: number) => {
    handleTransitioningUniforms(active, start + ms)
    return u.value
  }
  return { change, tick, active }
}

test.each([Preset.minimal, Preset.depth])(
  '%s reverses from the current zoom, even before the first frame',
  (preset) => {
    const { change, tick, active } = lens(preset)
    const initial = tick(0)
    change(Mode.select)
    change(Mode.preview)
    expect(active.size).toBe(0)
    expect(tick(200)).toBe(initial)
    change(Mode.select)
    const partial = tick(400)
    expect(partial).not.toBe(initial)
    change(Mode.preview)
    expect(tick(0)).toBeCloseTo(Number(partial), 6)
    expect(tick(20000)).toBe(initial)
    expect(active.size).toBe(0)
  },
)

test('Minimal eases out of full magnification at the same rate across refresh rates', () => {
  const run = (hz: number) => {
    const { change, tick } = lens(Preset.minimal)
    change(Mode.select)
    expect(tick(10000)).toBe(1.5)
    change(Mode.preview)
    expect(tick(1000 / hz)).toBeGreaterThan(1.498)
    for (let i = 2; i < hz; i++) tick((1000 * i) / hz)
    return tick(1000)
  }
  expect(run(60)).toBeCloseTo(Number(run(144)), 6)
})
