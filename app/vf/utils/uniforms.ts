import type { THEME } from '../../consts'
import { VOROFORCE_MODE, VOROFORCE_PRESET } from '../consts'
import { MIN_LERP_EASING_TYPES, easedMinLerp } from './math'

export type BaseConfigUniform =
  | {
      value?: boolean
      transition: never
      targetValue: never
      targetFactor: never
      targetEasing: never
    }
  | {
      value?: number
      transition?: boolean
      targetValue?: number
      targetFactor?: number
      targetEasing?: MIN_LERP_EASING_TYPES
    }

export type ConfigUniform = BaseConfigUniform & {
  modes?: Record<VOROFORCE_MODE | 'default', BaseConfigUniform>
  themes?: Record<THEME | 'default', BaseConfigUniform>
  initial?: BaseConfigUniform
  motion?: { start: number; time: number; response: number; magnify: boolean }
}

export type ConfigUniforms = Map<string, ConfigUniform>

function modeMotion(
  key: string,
  start: number,
  mode: VOROFORCE_MODE,
  preset?: VOROFORCE_PRESET,
  webgpuVoronoi = false,
) {
  const strength = key === 'fCenterForceBulgeStrength'
  const radius = key === 'fCenterForceBulgeRadius'
  if (!strength && !radius && key !== 'fWeightOffsetScaleMod') return
  if (preset !== VOROFORCE_PRESET.minimal && preset !== VOROFORCE_PRESET.depth)
    return

  // Depth's expanding grid takes longer to take over magnification than
  // it takes to contract. Releasing the lens early shrinks the poster.
  const minimal = preset === VOROFORCE_PRESET.minimal
  let response = 350
  if (!minimal) {
    response = mode === VOROFORCE_MODE.select ? 1330 : 700
    // Keep the center lifted while the outer rows start moving. On
    // return, let them close before restoring Preview magnification.
    if (webgpuVoronoi && strength)
      response = mode === VOROFORCE_MODE.select ? 2200 : 980
    if (radius) response = 530
  }
  return {
    start,
    time: performance.now(),
    response,
    magnify: minimal && strength,
  }
}

function sampleMotion(
  motion: NonNullable<ConfigUniform['motion']>,
  end: number,
  now: number,
) {
  const { start, time, response, magnify } = motion
  const t = Math.max(0, now - time) / response
  const remaining = (1 + t) * Math.exp(-t)
  if (remaining * Math.abs(end - start) < 0.0001) return end
  // At the lens center the projected scale is 1 / (1 - strength / 2).
  // Ease that scale so the largest poster doesn't collapse on exit.
  if (magnify)
    return 2 - 1 / (remaining / (2 - start) + (1 - remaining) / (2 - end))
  return end + (start - end) * remaining
}

export const handleTransitioningUniforms = (
  uniforms: ConfigUniforms,
  now = performance.now(),
) => {
  uniforms.forEach((uniform, key) => {
    if (
      typeof uniform.value === 'number' &&
      typeof uniform.targetValue === 'number'
    ) {
      uniform.value = uniform.motion
        ? sampleMotion(uniform.motion, uniform.targetValue, now)
        : easedMinLerp(
            uniform.value,
            uniform.targetValue,
            uniform.targetFactor ?? 0.025,
            uniform.targetEasing ?? MIN_LERP_EASING_TYPES.linear,
            0.001,
          )
      if (uniform.value === uniform.targetValue) {
        uniform.targetValue = undefined
        uniform.motion = undefined
        uniforms.delete(key)
      }
    }
  })
}

export const updateUniforms = (
  uniforms: ConfigUniforms,
  updates: Record<string, number | boolean>,
  transitioningUniforms?: ConfigUniforms,
) => {
  Object.entries(updates).forEach(([key, value]) => {
    const uniform = uniforms.get(key)
    if (uniform) {
      if (
        transitioningUniforms &&
        typeof value === 'number' &&
        uniform.transition
      ) {
        if (uniform.value !== value) {
          uniform.targetValue = value
          if (!transitioningUniforms.has(key)) {
            transitioningUniforms.set(key, uniform)
          }
        }
      } else {
        uniform.value = value
      }
    }
  })
}

export const updateUniformsByMode = (
  uniforms: ConfigUniforms,
  mode: VOROFORCE_MODE,
  transitioningUniforms?: ConfigUniforms,
  preset?: VOROFORCE_PRESET,
  webgpuVoronoi = false,
) => {
  uniforms.forEach((uniform, key) => {
    const uniformMode = uniform.modes?.[mode] ?? uniform.modes?.default
    if (uniformMode) {
      const value = uniformMode.value
      if (
        transitioningUniforms &&
        typeof value === 'number' &&
        uniform.transition
      ) {
        if (uniform.value === value) {
          // A second switch can arrive before the first animation tick.
          uniform.motion = undefined
          uniform.targetValue = undefined
          if (transitioningUniforms.get(key) === uniform)
            transitioningUniforms.delete(key)
        } else {
          uniform.motion =
            typeof uniform.value === 'number'
              ? modeMotion(key, uniform.value, mode, preset, webgpuVoronoi)
              : undefined
          uniform.targetValue = value
          if (!transitioningUniforms.has(key)) {
            transitioningUniforms.set(key, uniform)
          }
        }
      } else {
        uniform.value = value
      }
    }
  })
}

export const updateUniformsByTheme = (
  uniforms: ConfigUniforms,
  theme: THEME,
  transitioningUniforms?: ConfigUniforms,
) => {
  uniforms.forEach((uniform, key) => {
    const uniformTheme = uniform.themes?.[theme] ?? uniform.themes?.default
    if (uniformTheme) {
      const value = uniformTheme.value
      if (
        transitioningUniforms &&
        typeof value === 'number' &&
        uniform.transition
      ) {
        if (uniform.value !== value) {
          uniform.targetValue = value
          if (!transitioningUniforms.has(key)) {
            transitioningUniforms.set(key, uniform)
          }
        }
      } else {
        uniform.value = value
      }
    }
  })
}
