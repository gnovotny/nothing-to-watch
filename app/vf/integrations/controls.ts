import { mergeConfigs } from '√'
import { store } from '../../store'
import { VOROFORCE_MODE } from '../consts'
import type { VoroforceCell, VoroforceInstance } from '../types'
import { getCellFilm } from '../utils'

export const handleControls = () => {
  const {
    setFilm,
    voroforce,
    filmBatches,
    configUniforms: {
      main: mainUniforms,
      transitioning: transitioningUniforms,
    },
    mode,
  } = store.getState()

  if (!voroforce?.controls) return

  const { controls } = voroforce

  // A previous poster's metadata can arrive after a newer focus or selection.
  let latestRequest = 0
  const updateFilm = async ({ cell }: { cell?: VoroforceCell }) => {
    const request = ++latestRequest
    if (!cell) return
    const film = await getCellFilm(cell, filmBatches)
    if (request === latestRequest && store.getState().voroforce === voroforce)
      setFilm(film)
  }
  controls.listen('focused', updateFilm as EventListener)
  controls.listen('selected', updateFilm as EventListener)

  controls.listen('pointerFrozenChange', (async ({
    frozen,
  }: { frozen: boolean }) => {
    const uniformKey = 'fUnweightedEffectMod'
    const uniform = mainUniforms.get(uniformKey)
    if (!uniform) return
    const value =
      [VOROFORCE_MODE.preview, VOROFORCE_MODE.select].includes(mode) && frozen
        ? 1
        : 0
    if (transitioningUniforms && uniform.transition) {
      if (uniform.value !== value) {
        uniform.targetValue = value
        if (!transitioningUniforms.has(uniformKey)) {
          transitioningUniforms.set(uniformKey, uniform)
        }
      }
    } else {
      uniform.value = value
    }
  }) as unknown as EventListener)
}

export const updateControlsByMode = (
  controls: VoroforceInstance['controls'],
  mode: VOROFORCE_MODE,
  controlsConfig: VoroforceInstance['config']['controls'],
) => {
  controls.updateConfig(
    mergeConfigs(controlsConfig.default, controlsConfig.modes?.[mode]),
  )
}
