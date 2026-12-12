import voroforce from '√/index'

import { store } from '../store'
import { initVoroforceIntegrations } from './integrations'
import type { VoroforceInstance } from './types'
import { getVoroforceConfig, getVoroforceConfigUniforms } from './utils'

let generation = 0

export const initVoroforce = async ({
  // biome-ignore lint/style/noNonNullAssertion: exists
  container = document.getElementById('voroforce')!,
  force,
}: {
  container?: HTMLElement
  force?: boolean
} = {}) => {
  const state = store.getState()
  if (state.voroforce) return // already initialized
  if (!force && !state.preset) return

  const config = getVoroforceConfig(state)
  const request = ++generation
  let backend:
    | Awaited<ReturnType<typeof import('√/webgpu/minimal').prepareMinimal>>
    | undefined
  if (config.display.renderer?.webgpu) {
    try {
      const { prepareMinimal } = await import('√/webgpu/minimal')
      backend = await prepareMinimal(
        config.cells,
        config.display.renderer.fastSearch,
      )
    } catch (error) {
      console.warn('Using WebGL renderer', error)
    }
    if (request !== generation || store.getState().preset !== state.preset) {
      backend?.gpu.dispose()
      return
    }
  }
  store.setState({
    container,
    voroforce: voroforce(container, config, backend) as VoroforceInstance,
    config,
    configUniforms: getVoroforceConfigUniforms(config, state.mode, state.theme),
  })
  initVoroforceIntegrations()
}
