import { Store } from '../../../common/helpers/store'

import { updateNeighbors } from '../neighbors-step'
import ForcesSimulationStep from './index'

let step

self.onmessage = (e) => {
  const event = e.data
  switch (event.type) {
    case 'init': {
      step = new ForcesSimulationStep(
        Store.fromSimulationWorkerState(event.state),
      )
      updateNeighbors(step.store)
      break
    }
    case 'update':
      step.update()
      postMessage({
        type: 'updated',
      })
      break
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
