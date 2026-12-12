import { isNumber, minLerp } from '../../../utils'
import BaseSimulationStep from '../common/base-simulation-step'
import * as forceFunctions from './forces'

export default class ForcesSimulationStep extends BaseSimulationStep {
  forces = []
  latticeNeedsRefresh = true

  constructor(store, options) {
    super(store, options)

    this.gpu = options?.gpu
    this.initMediaProperties()

    this.initializeCells()
    this.handleForcesConfig()
    this.start()
  }

  updateConfig(config) {
    super.updateConfig(config)
    this.config = config.simulation.steps.force ?? {}

    this.updateParameters(this.config.parameters)
  }

  updateParameters(parameters, config = { forceTransition: false }) {
    if (!parameters) return
    if (this.parameters && (config?.forceTransition || parameters.transition)) {
      this.targetParameters = {
        alpha: parameters.alpha,
        velocityDecay: parameters.velocityDecay,
      }
    } else {
      this.parameters = parameters
    }
  }

  initMediaProperties() {
    this.mediaConfig = this.globalConfig.media
    if (!this.mediaConfig.enabled) return

    this.mediaVersionRevision = this.store.get('sharedMediaVersionRevision')
    this.sharedLoadedMediaVersionLayersData = this.store.get(
      'sharedLoadedMediaVersionLayersData',
    )

    this.mediaVersionLayerLoadRequests = this.mediaConfig.versions.map(
      () => new Set([]),
    )
  }

  handleForcesConfig() {
    this.gpu?.reset(this.latticeNeedsRefresh, this.globalConfig.lattice)
    const forcesConfig = this.config.forces
    this.isReusableSingleForceConfig = !Array.isArray(forcesConfig)

    if (this.isReusableSingleForceConfig) {
      if ('enabled' in forcesConfig && !forcesConfig.enabled) return
      const props = {
        cells: this.cells,
        refreshLattice:
          this.latticeNeedsRefresh || !this.reusableSingleForceBlueprint,
        dimensions: this.dimensions,
        pointer: this.pointer,
        sharedData: this.sharedData,
        config: forcesConfig,
        simulationStepConfig: this.config,
        simulationConfig: this.simulationConfig,
        globalConfig: this.globalConfig,
        handleEnd: this.handleEnd.bind(this),
        gpu: this.gpu,
        handleMedia: this.handleCellTargetMediaVersion.bind(this),
      }
      if (
        !this.reusableSingleForceBlueprint ||
        !this.reusableSingleForceBlueprint.init
      ) {
        this.reusableSingleForceBlueprint =
          forceFunctions[forcesConfig.type ?? 'omni']?.(props)
      }
      let force = this.reusableSingleForceBlueprint
      if (force.init) force = force.init(props)
      this.forces = [force]
      this.latticeNeedsRefresh = false
    } else {
      if (
        this.gpu?.originStep &&
        forcesConfig.length === 1 &&
        forcesConfig[0].type === 'origin'
      ) {
        this.forces = [
          (alpha, decay) =>
            this.gpu.originStep(this.cells, forcesConfig[0], alpha, decay),
        ]
        this.latticeNeedsRefresh = false
        return
      }
      this.reusableSingleForceBlueprint = undefined
      this.forces = []
      forcesConfig.forEach((forceConfig, index) => {
        if ('enabled' in forceConfig && !forceConfig.enabled) return
        const props = {
          cells: this.cells,
          dimensions: this.dimensions,
          pointer: this.pointer,
          sharedData: this.sharedData,
          config: forceConfig,
          simulationStepConfig: this.config,
          simulationConfig: this.simulationConfig,
          globalConfig: this.globalConfig,
          handleEnd:
            index === forcesConfig.length - 1
              ? this.handleEnd.bind(this)
              : undefined,
        }

        let force = forceFunctions[forceConfig.type ?? 'omni']?.(props)
        if (!force) return
        if (force.init) force = force.init(props)
        this.forces.push(force)
      })
    }
  }

  refresh() {
    this.latticeNeedsRefresh = true
    this.handleForcesConfig()
  }

  setConfig(config) {
    this.updateConfig(config)
    // Mode changes keep the current grid. Resizes go through refresh().
    this.handleForcesConfig()
  }

  tick() {
    if (this.mediaConfig.enabled) {
      this.mediaVersionLayerLoadRequests.forEach((set) => set.clear())
    }

    if (this.targetParameters) {
      this.parameters.alpha = minLerp(
        this.parameters.alpha,
        this.targetParameters.alpha,
        0.025,
      )
      this.parameters.velocityDecay = minLerp(
        this.parameters.velocityDecay,
        this.targetParameters.velocityDecay,
        0.025,
      )

      if (
        this.parameters.alpha === this.targetParameters.alpha &&
        this.parameters.velocityDecay === this.targetParameters.velocityDecay
      )
        this.targetParameters = null
    }

    for (let i = 0; i < this.forces.length; i++) {
      // Only the single omni force can dispatch asynchronously.
      const pending = this.forces[i](
        this.parameters.alpha,
        this.parameters.velocityDecay,
      )
      if (pending) {
        return pending.then(() => this.handleMediaVersionLayerLoadRequests())
      }
    }

    this.handleMediaVersionLayerLoadRequests()
  }

  handleEnd(cell) {
    cell.localX = cell.x += cell.vx *= 1 - this.parameters.velocityDecay
    cell.localY = cell.y += cell.vy *= 1 - this.parameters.velocityDecay

    cell.initialVx = cell.vx
    cell.initialVy = cell.vy

    this.handleCellTargetMediaVersion(cell)
  }

  handleCellTargetMediaVersion(cell) {
    if (!this.mediaConfig.enabled) return

    if (cell.targetMediaVersion !== cell.mediaVersion) {
      const mediaVersion = this.mediaConfig.versions[cell.targetMediaVersion]

      const layerIndex = Math.floor(
        (cell.id / (mediaVersion.cols * mediaVersion.rows)) %
          mediaVersion.layers,
      )

      switch (
        this.sharedLoadedMediaVersionLayersData[cell.targetMediaVersion].data[
          layerIndex
        ]
      ) {
        case 0:
          this.mediaVersionLayerLoadRequests[cell.targetMediaVersion].add(
            layerIndex,
          )
          break
        case 2:
          cell.mediaVersion = cell.targetMediaVersion
          // Publish the write immediately, even if rendering overlaps this tick.
          Atomics.add(this.mediaVersionRevision, 0, 1)
          break
      }
    }
  }

  handleMediaVersionLayerLoadRequests() {
    if (!this.mediaConfig.enabled) return

    this.mediaVersionLayerLoadRequests.forEach((set, versionIndex) => {
      if (set.size > 0) {
        const layers = Array.from(set)
        if (this.isWorker) {
          postMessage({
            type: 'mediaVersionLayerLoadRequests',
            data: {
              versionIndex,
              layers,
            },
          })
        } else {
          this.store.get('loader').requestMediaLayerLoad(versionIndex, layers)
        }
      }
    })
  }

  initializeCells() {
    if (this.globalConfig.lattice.enabled) return
    const INITIAL_RADIUS = 10
    const INITIAL_ANGLE = Math.PI * (3 - Math.sqrt(5))

    for (let i = 0, n = this.numCells, cell; i < n; ++i) {
      cell = this.cells[i]
      cell.index = i
      if (cell.fx != null) cell.x = cell.fx
      if (cell.fy != null) cell.y = cell.fy
      if (!isNumber(cell.x) || !isNumber(cell.y)) {
        const radius = INITIAL_RADIUS * Math.sqrt(0.5 + i)
        const angle = i * INITIAL_ANGLE
        cell.x = radius * Math.cos(angle)
        cell.y = radius * Math.sin(angle)
      }
      if (!isNumber(cell.vx) || !isNumber(cell.vy)) {
        cell.vx = cell.vy = 0
      }
    }
  }

  update() {
    if (this.running) return this.tick()
  }
}
