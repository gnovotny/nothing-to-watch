import BaseSimulation from './base-simulation'

export default class MultiThreadedSimulation extends BaseSimulation {
  pendingUpdates = 0

  constructor(store, options) {
    super(store, options)
    this.forceWorker = new Worker(
      new URL('./steps/forces-step/worker', import.meta.url),
      {
        type: 'module',
        name: 'force-worker',
      },
    )

    this.forceWorker.addEventListener('message', ({ data: { type, data } }) => {
      switch (type) {
        case 'mediaVersionLayerLoadRequests':
          this.store
            .get('loader')
            .requestMediaLayerLoad(data.versionIndex, data.layers)
          break
        case 'updated':
          this.pendingUpdates--
          if (this.pendingUpdates === 0) this.onUpdated()
          break
        case 'resized':
          this.onResize?.()
          break
      }
    })

    this.forceWorker.postMessage({
      type: 'init',
      state: this.store.getSimulationWorkerState(),
    })
  }

  update() {
    // Keep one readback in flight. The next tick samples the latest pointer.
    if (this.globalConfig.multiThreading.webgpu && this.pendingUpdates) return
    this.pendingUpdates++
    this.forceWorker.postMessage({ type: 'update' })
  }

  resize(dimensions, onResize) {
    this.onResize = onResize
    this.forceWorker.postMessage({
      type: 'resize',
      data: { config: this.store.getSimulationWorkerConfig(), dimensions },
    })
  }

  dispose() {
    this.forceWorker.terminate()
    super.dispose()
  }

  handleDevToolsChange() {
    this.updateForceWorkerConfig()
  }

  updateForceWorkerConfig() {
    this.forceWorker.postMessage({
      type: 'setConfig',
      data: this.store.getSimulationWorkerConfig(),
    })
  }

  handleForceStepConfigUpdated() {
    this.updateForceWorkerConfig()
  }

  handleForceStepConfigParametersUpdated() {
    this.forceWorker.postMessage({
      type: 'updateParameters',
      data: this.globalConfig.simulation?.steps?.force?.parameters ?? {},
    })
  }
}
