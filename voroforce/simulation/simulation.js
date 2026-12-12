import BaseSimulation from './base-simulation'
import ForcesSimulationStep from './steps/forces-step'
import { updateNeighbors } from './steps/neighbors-step'

export default class Simulation extends BaseSimulation {
  constructor(store, options) {
    super(store, options)
    this.forceStep = new ForcesSimulationStep(this.store, options)
    if (!this.forceStep.gpu) updateNeighbors(this.store)
  }

  update() {
    this.forceStep.update()

    this.onUpdated()
  }

  handleDevToolsChange() {
    this.forceStep.handleForcesConfig()
  }

  resize(dimensions, onResize) {
    this.forceStep.resize(dimensions)
    if (!this.forceStep.gpu) updateNeighbors(this.store)
    onResize?.()
  }

  handleForceStepConfigUpdated() {
    this.forceStep.setConfig(this.globalConfig)
  }

  handleForceStepConfigParametersUpdated() {
    this.forceStep.updateParameters(
      this.globalConfig.simulation?.steps?.force?.parameters ?? {},
      { forceTransition: true },
    )
  }
}
