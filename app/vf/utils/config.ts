import { mergeConfigs } from '√'
import baseConfig from '../config'
import presets from '../presets'

import type { THEME } from '../../consts'
import type { StoreState } from '../../store'
import {
  DEFAULT_VOROFORCE_PRESET,
  type Geometry,
  type VOROFORCE_MODE,
  VOROFORCE_PRESET,
  meshRoundingValue,
  supportsMesh,
} from '../consts'
import type { VoroforceCell, VoroforceInstance } from '../types'
import type { Film } from './films'
import type { ConfigUniform } from './uniforms'

export type CustomLink = {
  name: string
  baseUrl: string
  slug: boolean
  property: 'title' | 'tmdbId' | 'imdbId'
}

export type UserConfig = {
  cells?: number
  devTools?: boolean
  fastDepth?: boolean
  fullResolution?: boolean
  customLinks?: CustomLink[]
  favorites?: {
    [key: Film['tmdbId']]: {
      cellId: VoroforceCell['id']
      title: Film['title']
      year: Film['year']
      tagline: Film['tagline']
      tmdbId: Film['tmdbId']
      imdbId?: Film['imdbId']
      poster?: Film['poster']
    }
  }
}

const handleCustomLinkParam = (
  customLinkBase64Param: string,
  state: StoreState,
) => {
  const { userConfig, setUserConfig } = state
  try {
    const customLink = JSON.parse(window.atob(customLinkBase64Param))
    userConfig.customLinks = [...(userConfig.customLinks ?? [])]
    const sameNameIndex = userConfig.customLinks.findIndex(
      ({ name }) => name === customLink.name,
    )
    if (sameNameIndex !== -1) {
      userConfig.customLinks[sameNameIndex] = customLink
    } else {
      userConfig.customLinks.push(customLink)
    }
    setUserConfig(userConfig)
    window.history.replaceState({}, document.title, '/')
  } catch (e) {}
}

export function resolveDisplaySettings(
  params: URLSearchParams,
  saved: Pick<StoreState, 'preset' | 'geometry' | 'meshRounding'>,
) {
  const requested = params.get('preset')
  const geometry = params.get('geometry')
  const legacy = requested === 'mesh'
  const preset = legacy
    ? params.get('depth') === '1'
      ? VOROFORCE_PRESET.depth
      : VOROFORCE_PRESET.minimal
    : (Object.values(VOROFORCE_PRESET).find((value) => value === requested) ??
      saved.preset)
  const preference: Geometry =
    geometry === 'mesh' || geometry === 'voronoi'
      ? geometry
      : legacy
        ? 'mesh'
        : saved.geometry
  return {
    preset,
    geometry: preference,
    meshRounding: meshRoundingValue(
      params.get('meshRounding'),
      saved.meshRounding,
    ),
  }
}

export function renderingOptions(params: URLSearchParams, saved: UserConfig) {
  return {
    fastDepth: params.has('depthMode')
      ? params.get('depthMode') === 'analytic'
      : !!saved.fastDepth,
    resolution:
      params.get('resolution') ?? (saved.fullResolution ? 'full' : null),
  }
}

export const getVoroforceConfig = (state: StoreState) => {
  const {
    userConfig,
    preset = DEFAULT_VOROFORCE_PRESET,
    cellLimit,
    mode,
    geometry,
  } = state
  const urlParams = new URLSearchParams(window.location.search)
  // Original Mesh previews used Minimal's simulation even with Depth enabled.
  const basePreset =
    urlParams.get('preset') === 'mesh' && geometry === 'mesh'
      ? VOROFORCE_PRESET.minimal
      : preset
  const cellsOverrideParam = urlParams.get('cells')
  const customLinkBase64Param = urlParams.get('customLinkBase64')

  let config = mergeConfigs(
    baseConfig,
    (presets as unknown as Record<VOROFORCE_PRESET, typeof baseConfig>)[
      basePreset
    ],
  )
  if (config.modes?.[mode]) {
    config = mergeConfigs(config, config.modes?.[mode])
  }

  if (customLinkBase64Param) {
    handleCustomLinkParam(customLinkBase64Param, state)
  }

  config.cells = cellsOverrideParam
    ? Number.parseInt(cellsOverrideParam)
    : (cellLimit ?? config.cells)

  if ('devTools' in userConfig) {
    config.devTools.enabled = !!userConfig.devTools
  }

  // Keep the standalone GPU simulation available with the WebGL renderer.
  // Chaos loses focus on its expanded lattice with GPU simulation.
  const gpuSimulation =
    preset !== VOROFORCE_PRESET.chaos &&
    urlParams.get('simulation') === 'webgpu'
  const renderer =
    urlParams.get('renderer') ??
    (gpuSimulation || state.engine === 'webgl' ? 'webgl' : 'auto')
  if (gpuSimulation) {
    config.multiThreading = { ...config.multiThreading, webgpu: true }
  }

  // Both simulation backends use the preset to carry motion across modes.
  config.display.renderer = { ...config.display.renderer, preset }
  if (
    (renderer === 'auto' || renderer === 'webgpu') &&
    'gpu' in navigator &&
    navigator.gpu &&
    [
      VOROFORCE_PRESET.minimal,
      VOROFORCE_PRESET.depth,
      VOROFORCE_PRESET.mobile,
    ].includes(preset)
  ) {
    const options = renderingOptions(urlParams, userConfig)
    config.display = {
      ...config.display,
      renderer: {
        ...config.display.renderer,
        webgpu: true,
        automatic: renderer === 'auto',
        geometry: supportsMesh(preset) ? geometry : 'voronoi',
        meshRounding: state.meshRounding,
        analyticDepth: preset === VOROFORCE_PRESET.depth && options.fastDepth,
        resolution: options.resolution,
        search: urlParams.get('search') ?? 'auto',
      },
    }
  }
  return config
}

const processVoroforceStageConfigUniforms = (
  stageConfigUniforms: Record<string, ConfigUniform>,
  transitioning: Map<string, ConfigUniform>,
  mode: VOROFORCE_MODE,
  theme: THEME,
) => {
  return new Map<string, ConfigUniform>(
    Object.entries(stageConfigUniforms).map(([key, uniform]) => {
      if (typeof uniform.value === 'undefined') {
        const uniformValue = uniform.modes
          ? typeof uniform.modes?.[mode]?.value !== 'undefined'
            ? uniform.modes[mode].value
            : (uniform.modes?.default?.value ?? 0)
          : typeof uniform.themes?.[theme]?.value !== 'undefined'
            ? uniform.themes[theme].value
            : (uniform.themes?.default?.value ?? 0)

        if (
          uniform.transition &&
          typeof uniform.initial?.value === 'number' &&
          typeof uniformValue === 'number'
        ) {
          uniform.value = uniform.initial.value

          uniform.targetValue = uniformValue
          if (!transitioning.has(key)) {
            transitioning.set(key, uniform)
          }
        } else {
          uniform.value = uniformValue as number
        }
      }
      return [key, uniform]
    }),
  )
}

export const getVoroforceConfigUniforms = (
  config: VoroforceInstance['config'],
  mode: VOROFORCE_MODE,
  theme: THEME,
) => {
  const {
    display: {
      scene: {
        main: { uniforms: mainConfigUniforms = {} },
        post: { uniforms: postConfigUniforms = {} },
      },
    },
  } = config

  const transitioning = new Map<string, ConfigUniform>()

  return {
    main: processVoroforceStageConfigUniforms(
      mainConfigUniforms,
      transitioning,
      mode,
      theme,
    ),
    post: processVoroforceStageConfigUniforms(
      postConfigUniforms,
      transitioning,
      mode,
      theme,
    ),
    transitioning,
  }
}
