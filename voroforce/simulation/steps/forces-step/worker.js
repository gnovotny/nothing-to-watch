import { Store } from '../../../common/helpers/store'
import { GpuLattice } from '../../../webgpu/lattice'

import { updateNeighbors } from '../neighbors-step'
import ForcesSimulationStep from './index'

let step
let pending
self.onmessage = ({ data }) => {
  // Keep config changes and resizes ordered with asynchronous GPU steps.
  if (data.type === 'init' && data.state.config.multiThreading?.webgpu) {
    pending = initGpu(data.state)
  } else if (pending) {
    pending = pending.then(() => handleMessage(data))
  } else {
    handleMessage(data)
  }
}

async function initGpu(state) {
  let gpu
  try {
    gpu = await GpuLattice.create()
    console.info('WebGPU lattice ready (WebGL display)')
  } catch (error) {
    console.warn('Using CPU simulation', error)
  }
  init(state, gpu)
}

function init(state, gpu) {
  step = new ForcesSimulationStep(Store.fromSimulationWorkerState(state), {
    gpu,
  })
  updateNeighbors(step.store)
}

function fallback(error) {
  console.warn('Using CPU simulation', error)
  step.gpu?.dispose()
  step.gpu = undefined
  step.handleForcesConfig()
}

function updated() {
  postMessage({ type: 'updated' })
}

function handleMessage(event) {
  switch (event.type) {
    case 'init': {
      init(event.state)
      break
    }
    case 'update': {
      const result = step.update()
      if (result) return result.catch(fallback).then(updated)
      updated()
      break
    }
    case 'setConfig': {
      const config = event.data
      step.store.set('config', config)
      step.setConfig(config)
      break
    }
    case 'updateParameters': {
      const parameters = event.data
      step.updateParameters(parameters, { forceTransition: true })
      break
    }
    case 'resize':
      step.store.set('config', event.data.config)
      step.store.get('dimensions').set(event.data.dimensions)
      step.setConfigAndResize(event.data.config)
      updateNeighbors(step.store)
      postMessage({
        type: 'resized',
      })
      break
  }
}
