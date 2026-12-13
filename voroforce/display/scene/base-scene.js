import { Geometry, Mesh, Program, Texture, Transform, Triangle } from 'ogl'
import { lerp } from '../../utils'
import devPointFragmentShader from './shaders/dev/dev-points.frag'
import devPointVertexShader from './shaders/dev/dev-points.vert'
import { CompressedMediaGridArrayTexture } from './utils/compressed-media-grid-array-texture'
import { copyRenderTargetToCanvas } from './utils/copy-render-target-to-canvas'
import { NoDepthMultiRenderTarget } from './utils/no-depth-multi-render-target'
import { readPixelsAsync } from './utils/read-pixels-async'
import { setShaderDefines } from './utils/shader-defines'
import { VirtualMediaGridArrayTexture } from './utils/virtual-media-grid-array-texture'

export default class BaseScene {
  mainRenderTargets = null
  postRenderTargets = null
  activeMainRenderTarget = null
  activePostRenderTarget = null
  mainReady = false
  postReady = false

  constructor(app) {
    this.init(app)
  }

  init(app) {
    this.initProperties(app)
    this.initCustom()
    this.initMedia()
    this.initMeshes()
  }

  initProperties(app) {
    this.app = app
    this.store = app.store
    this.ticker = this.store.get('ticker')
    this.globalConfig = this.store.get('config')
    this.appConfig = this.app.config
    this.config = this.appConfig.scene
    this.gl = this.app.renderer.gl
    this.loader = this.store.get('loader')
    this.cells = this.app.cells
    this.pointer = this.store.get('sharedPointer')
    this.sharedData = this.store.get('sharedData')
    this.numCells = this.cells.length
    this.dimensions = this.app.dimensions
    this.camera = this.app.controls?.camera
    this.instance = new Transform()
    this.refreshResolutionUniform(this.dimensions)
  }

  initCustom() {}

  initMeshes() {
    this.initMain()
    this.initPost()
    this.initDev()
  }

  update() {
    this.beforeUpdate()

    this.updateMedia()
    // Offscreen post-processing reads the previous frame. Finish it before
    // the main pass overwrites the shared color and edge textures.
    this.updatePost()
    this.postReady = this.mainReady
    this.updateMain()
    this.mainReady = true
    this.updateDev()

    this.afterUpdate()
  }

  beforeUpdate() {
    if (this.mainBaseUniforms) {
      const { rows, cols, cellWidth, cellHeight } = this.globalConfig.lattice

      this.mainBaseUniforms.iLatticeCols.value = cols
      this.mainBaseUniforms.iLatticeRows.value = rows
      this.mainBaseUniforms.fLatticeCellWidth.value = cellWidth
      this.mainBaseUniforms.fLatticeCellHeight.value = cellHeight
    }

    if (this.baseUniforms) {
      if (this.cells.focused)
        this.baseUniforms.iFocusedIndex.value = this.cells.focused.index

      this.baseUniforms.iTime.value = this.ticker.elapsed / 1000
      this.readPointer(this.baseUniforms.fPointer.value)
      this.updateCenterForceUniforms()
    }

    this.beforeUpdateCustom()
  }
  afterUpdate() {
    this.afterUpdateCustom()
  }

  beforeUpdateCustom() {}
  afterUpdateCustom() {}

  resize(dimensions = this.dimensions) {
    this.refreshResolutionUniform(dimensions)
    this.mainReady = this.postReady = false
    this.resizeMain()
    this.resizePost()
    this.resizeDev()
    this.refreshCustom()
  }

  initMain() {
    if (!this.config.main?.enabled) return

    this.mainProgram = this.initProgram(
      this.config.main,
      this.initMainUniforms(),
    )

    this.mainMesh = new Mesh(this.gl, {
      geometry: this.initGeometry(this.config.main),
      program: this.mainProgram,
    })

    if (!this.mainRenderTargets && !this.config.post?.enabled)
      this.mainMesh.setParent(this.instance)
  }

  initPost() {
    if (!this.config.post?.enabled) return

    this.postProgram = this.initProgram(
      this.config.post,
      this.initPostUniforms(),
    )

    this.postMesh = new Mesh(this.gl, {
      geometry: this.initGeometry(this.config.post),
      program: this.postProgram,
    })

    if (!this.postRenderTargets) this.postMesh.setParent(this.instance)
  }

  initDev() {
    if (!this.config.dev?.enabled) return

    if (!this.devPointsMesh) {
      this.devPointsGeometry = new Geometry(this.gl, {
        position: {
          size: 2,
          data: this.store.get('sharedCellCoords'),
        },
      })

      this.devPointsProgram = new Program(this.gl, {
        vertex: devPointVertexShader,
        fragment: devPointFragmentShader,
        uniforms: {
          iResolution: { value: this.resolutionUniform },
        },
        transparent: true,
      })

      this.devPointsMesh = new Mesh(this.gl, {
        geometry: this.devPointsGeometry,
        program: this.devPointsProgram,
        mode: this.gl.POINTS,
      })
    }

    if (!this.mainRenderTargets || this.config.post?.enabled)
      this.devPointsMesh.setParent(this.instance)
  }

  stopDev() {
    if (!this.devPointsMesh) return
    this.devPointsMesh.setParent(null)
  }

  resizeMain() {
    if (!this.config.main?.enabled) return

    this.mainProgram.uniforms.iResolution.value = this.resolutionUniform

    if (this.baseUniforms) {
      // todo hacky solution
      setTimeout(() => this.resetCenterForceUniforms(), 100)
    }

    this.mainRenderTargets?.forEach((target) =>
      target.setSize(this.app.canvas.width, this.app.canvas.height),
    )
  }

  resizePost() {
    if (!this.config.post?.enabled) return

    this.postProgram.uniforms.iResolution.value = this.resolutionUniform
    this.postRenderTargets?.forEach((target) =>
      target.setSize(this.app.canvas.width, this.app.canvas.height),
    )
  }

  resizeDev() {
    if (this.devPointsProgram) {
      this.devPointsProgram.uniforms.iResolution.value = this.resolutionUniform
    }
  }

  updateMain() {
    if (!this.config.main?.enabled) return

    if (this.activeMainRenderTarget) {
      this.app.renderer.instance.render({
        scene: this.mainMesh,
        sort: false,
        update: false,
        camera: this.camera,
        target: this.activeMainRenderTarget,
      })

      if (!this.mainMesh.parent && !this.config.post?.enabled) {
        copyRenderTargetToCanvas(
          this.gl,
          this.activeMainRenderTarget,
          this.app.canvas,
        )
      }
    }
  }

  updatePost() {
    if (!this.config.post?.enabled) return

    if (this.activePostRenderTarget) {
      this.app.renderer.instance.render({
        scene: this.postMesh,
        sort: false,
        update: false,
        camera: this.camera,
        target: this.activePostRenderTarget,
      })

      if (!this.postMesh.parent) {
        copyRenderTargetToCanvas(
          this.gl,
          this.activePostRenderTarget,
          this.app.canvas,
        )
      }
    }
  }

  updateDev() {
    if (!this.config.dev?.enabled) return
    this.devPointsGeometry.attributes.position.needsUpdate = true

    if (this.activeMainRenderTarget && !this.config.post?.enabled) {
      this.app.renderer.instance.render({
        scene: this.devPointsMesh,
        sort: false,
        update: false,
        camera: this.camera,
        target: this.activeMainRenderTarget,
        clear: false,
      })
    }
  }

  refreshCustom() {}

  initGeometry(config) {
    return new Triangle(this.gl, {
      depth: config.depth,
    })
  }

  initProgram(config, uniforms) {
    let fragment = config.fragmentShader
    if (config.defines) fragment = setShaderDefines(fragment, config.defines)
    return new Program(this.gl, {
      vertex: config.vertexShader,
      fragment,
      uniforms,
    })
  }

  initRenderTargets(count = 1, options = {}) {
    const sharedTextures = new Map()
    return Array.from(
      { length: count },
      () =>
        new NoDepthMultiRenderTarget(this.gl, { ...options, sharedTextures }),
    )
  }

  refreshResolutionUniform(dimensions = this.dimensions) {
    this.resolutionUniform = [
      dimensions.width,
      dimensions.height,
      this.appConfig.renderer?.pixelRatio ?? dimensions.pixelRatio,
    ]
  }

  getCompressedMediaVersions() {
    const compressedMediaVersions = this.globalConfig.media.versions.filter(
      ({ type }) => !type || type === 'compressed-grid',
    )
    compressedMediaVersions.length = 3 // todo hard limit
    return compressedMediaVersions
  }

  getUnCompressedMediaVersions() {
    const uncompressedMediaVersions = this.globalConfig.media.versions.filter(
      ({ type }) => type && type !== 'compressed-grid',
    )
    uncompressedMediaVersions.length = 1 // todo hard limit
    return uncompressedMediaVersions
  }

  initMedia() {
    if (!this.globalConfig.media?.enabled) {
      const emptyTex = new Texture(this.gl, {})
      this.compressedMediaGridTextures = this.getCompressedMediaVersions().map(
        () => emptyTex,
      )
      this.virtualMediaGridTextures = this.globalConfig.media.versions
        .filter(({ type }) => type && type !== 'compressed-grid')
        .map(() => emptyTex)

      return
    }

    this.compressedMediaGridTextures = this.getCompressedMediaVersions().map(
      (mediaVersion) => {
        if (!mediaVersion) return new Texture(this.gl, {})
        const { width, height, layers } = mediaVersion
        return new CompressedMediaGridArrayTexture(this.gl, {
          width,
          height,
          length: layers,
          compressionFormat: this.globalConfig.media.compressionFormat,
        })
      },
    )

    this.virtualMediaGridTextures = this.getUnCompressedMediaVersions().map(
      (mediaVersion) => {
        const { width, height, layers } = mediaVersion
        return new VirtualMediaGridArrayTexture(this.gl, {
          width,
          height,
          length: layers,
          mediaVersion,
        })
      },
    )

    this.loader.addEventListener(
      'mediaLayerLoaded',
      ({ data: { versionIndex, layerIndex, bytes, type } }) => {
        if (!type || type === 'compressed-grid') {
          this.compressedMediaGridTextures[versionIndex].prepareLayerUpdate?.(
            layerIndex,
            bytes,
          )
        } else {
          // TODO hardcoded to single version
          this.virtualMediaGridTextures[0].prepareLayerUpdate(layerIndex, bytes)
        }
      },
    )

    switch (this.globalConfig.media.preload) {
      case 'v0':
        this.loader.preloadAllMediaLayersVersion0()
        break
      case 'first':
        this.loader.preloadFirstMediaLayerAllGridVersions()
        break
    }
  }

  updateMedia() {
    if (!this.globalConfig.media?.enabled) return
  }

  initBaseMediaUniforms() {
    const compressedMediaVersions = this.getCompressedMediaVersions()
    const uncompressedMediaVersions = this.getUnCompressedMediaVersions()
    return {
      bMediaEnabled: { value: this.globalConfig.media?.enabled ?? false },
      uMediaV0Texture: { value: this.compressedMediaGridTextures[0] },
      uMediaV1Texture: { value: this.compressedMediaGridTextures[1] },
      uMediaV2Texture: { value: this.compressedMediaGridTextures[2] },
      uMediaV3Texture: {
        value: this.virtualMediaGridTextures[0] ?? new Texture(this.gl, {}),
      },
      iStdMediaVersionNumCols: {
        value: compressedMediaVersions?.map((v) => v?.cols ?? 0) ?? [0, 0, 0],
      },
      iStdMediaVersionNumRows: {
        value: compressedMediaVersions?.map((v) => v?.rows ?? 0) ?? [0, 0, 0],
      },
      iStdMediaVersionNumLayers: {
        value: compressedMediaVersions?.map((v) => v?.layers ?? 0) ?? [0, 0, 0],
      },
      iVirtMediaVersionNumCols: {
        value: uncompressedMediaVersions[0]?.virtualCols ?? 0,
      },
      iVirtMediaVersionNumRows: {
        value: uncompressedMediaVersions[0]?.virtualRows ?? 0,
      },
      iVirtMediaVersionNumLayers: {
        value: uncompressedMediaVersions[0]?.virtualLayers ?? 0,
      },
    }
  }

  readPointer(out = [0, 0]) {
    out[0] = this.pointer?.x ?? this.cells?.focused?.x ?? 0
    out[1] = this.pointer?.y ?? this.cells?.focused?.y ?? 0
    return out
  }

  readCenterForce(out = [0, 0]) {
    out[0] = this.sharedData?.centerForceX || this.dimensions.width / 2
    out[1] = this.sharedData?.centerForceY || this.dimensions.height / 2
    return out
  }

  getCenterForceStrengthMod() {
    return this.sharedData?.centerForceStrengthMod ?? 0
  }

  initCenterForceUniforms() {
    const centerForce = this.readCenterForce()
    const centerForceStrengthMod = this.getCenterForceStrengthMod()
    return {
      fCenterForce: { value: centerForce },
      fCenterForceStrengthMod: {
        value: centerForceStrengthMod,
      },
      fCenterForce2: { value: centerForce.slice() },
      fCenterForceStrengthMod2: {
        value: centerForceStrengthMod,
      },
      fCenterForce3: { value: centerForce.slice() },
      fCenterForceStrengthMod3: {
        value: centerForceStrengthMod,
      },
    }
  }

  updateCenterForceUniforms() {
    const centerForce = this.readCenterForce(
      this.baseUniforms.fCenterForce.value,
    )
    const centerForceStrengthMod = this.getCenterForceStrengthMod()
    this.baseUniforms.fCenterForceStrengthMod.value = centerForceStrengthMod

    const center2 = this.baseUniforms.fCenterForce2.value
    center2[0] = lerp(center2[0], centerForce[0], 0.125)
    center2[1] = lerp(center2[1], centerForce[1], 0.125)
    this.baseUniforms.fCenterForceStrengthMod2.value = lerp(
      this.baseUniforms.fCenterForceStrengthMod2.value,
      centerForceStrengthMod,
      0.125,
    )

    const center3 = this.baseUniforms.fCenterForce3.value
    center3[0] = lerp(center3[0], centerForce[0], 0.075)
    center3[1] = lerp(center3[1], centerForce[1], 0.075)
    this.baseUniforms.fCenterForceStrengthMod3.value = lerp(
      this.baseUniforms.fCenterForceStrengthMod3.value,
      centerForceStrengthMod,
      0.075,
    )
  }

  resetCenterForceUniforms() {
    const centerForce = this.readCenterForce(
      this.baseUniforms.fCenterForce.value,
    )
    const centerForceStrengthMod = this.getCenterForceStrengthMod()
    this.baseUniforms.fCenterForceStrengthMod.value = centerForceStrengthMod
    this.baseUniforms.fCenterForce2.value = centerForce.slice()
    this.baseUniforms.fCenterForceStrengthMod2.value = centerForceStrengthMod
    this.baseUniforms.fCenterForce3.value = centerForce.slice()
    this.baseUniforms.fCenterForceStrengthMod3.value = centerForceStrengthMod
  }

  initBaseUniforms() {
    if (!this.baseUniforms) {
      this.baseUniforms = {
        ...this.initBaseMediaUniforms(),
        iResolution: {
          value: this.resolutionUniform,
        },
        iFocusedIndex: { value: this.cells?.focused?.index ?? -1 },
        iNumCells: {
          value: this.cells.length,
        },
        iTime: { value: 0 },
        fPointer: { value: this.readPointer() },
        ...this.initCenterForceUniforms(),
      }
    }

    return this.baseUniforms
  }

  getConfigUniforms(config) {
    const uniforms = config.uniforms ?? {}
    Object.entries(uniforms).forEach(([k, v]) => {
      if (k.startsWith('iChannel')) {
        uniforms[k] = {
          value: new Texture(this.gl, {
            width: v.width,
            height: v.height,
            wrapS: this.gl.MIRRORED_REPEAT,
            wrapT: this.gl.MIRRORED_REPEAT,
          }),
        }
        const u = uniforms[k]
        this.loader.load(v.src, (image) => {
          u.value.image = image
        })
      }
    })

    // return kVsToUniforms(config.uniforms)
    return uniforms
  }

  initConfigUniforms() {
    if (!this.configUniforms)
      this.configUniforms = this.getConfigUniforms(this.config)

    return this.configUniforms
  }

  initMainBaseUniforms() {
    const { cellWidth, cellHeight, rows, cols } = this.globalConfig.lattice

    this.mainBaseUniforms = {
      fLatticeCellWidth: { value: cellWidth },
      fLatticeCellHeight: { value: cellHeight },
      iLatticeCols: { value: cols },
      iLatticeRows: { value: rows },
      iForcedMaxNeighborLevel: { value: 0 },
      fBorderRoundnessMod: { value: 1 },
      fBorderSmoothnessMod: { value: 1 },
      fBorderThicknessMod: { value: 1 },
      fBaseColor: { value: [0, 0, 0] },
      bDrawEdges: { value: !this.config.post?.enabled },
      bVoroEdgeBufferOutput: { value: this.config.post?.enabled },
    }
    return {
      ...this.initBaseUniforms(),
      ...this.mainBaseUniforms,
    }
  }

  initMainCustomUniforms() {
    return {}
  }

  initMainConfigUniforms() {
    return {
      ...this.initConfigUniforms(),
      ...this.getConfigUniforms(this.config.main),
    }
  }

  initMainUniforms() {
    this.mainUniforms = {
      ...this.initMainBaseUniforms(),
      ...this.initMainCustomUniforms(),
      ...this.initMainConfigUniforms(),
    }
    return this.mainUniforms
  }

  initPostBaseUniforms() {
    return this.initBaseUniforms()
  }

  initPostCustomUniforms() {
    return {}
  }

  initPostConfigUniforms() {
    return {
      ...this.initConfigUniforms(),
      ...this.getConfigUniforms(this.config.post),
    }
  }

  initPostUniforms() {
    return {
      ...this.initPostBaseUniforms(),
      ...this.initPostCustomUniforms(),
      ...this.initPostConfigUniforms(),
    }
  }

  initCellCoordsTexture() {
    this.cellCoordsTexture = new Texture(this.gl, {
      width: this.store.get('sharedCellCoordsTextureWidth'),
      height: this.store.get('sharedCellCoordsTextureHeight'),
      image: this.store.get('sharedCellCoords'),
      format: this.gl.RG,
      internalFormat: this.gl.RG32F,
      type: this.gl.FLOAT,
      wrapS: this.gl.CLAMP_TO_EDGE,
      wrapT: this.gl.CLAMP_TO_EDGE,
      minFilter: this.gl.NEAREST,
      magFilter: this.gl.NEAREST,
      generateMipmaps: false,
      flipY: false,
    })
  }

  getPositionRenderTarget() {
    return this.mainRenderTargets?.[0]
  }

  getPositionRenderTargetColorTexture(rt) {
    return rt.voroIndexBuffer?.index ?? 0
  }

  async getPositionCellIndices(position) {
    const rt = this.getPositionRenderTarget()
    if (!rt) return
    // Depth reads the previous main pass. Its first frame after resize has no IDs.
    if (rt === this.activePostRenderTarget ? !this.postReady : !this.mainReady)
      return null

    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, rt.buffer)

    if (rt.textures.length > 1) {
      this.gl.readBuffer(
        this.gl.COLOR_ATTACHMENT0 +
          this.getPositionRenderTargetColorTexture(rt),
      )
    }
    // Read the hover margin with the same fence as the center pixel.
    // Exact picks and clicks still read just one texel.
    const scale = rt.width / this.dimensions.width
    const focus = this.cells.focusedIndex
    const r =
      focus == null ? 0 : Math.round((position.focusMargin ?? 0) * scale)
    const x = Math.max(
      0,
      Math.min(
        rt.width - 1,
        Math.floor((position.x * rt.width) / this.dimensions.width),
      ),
    )
    const row = Math.floor((position.y * rt.height) / this.dimensions.height)
    const y = rt.height - 1 - Math.max(0, Math.min(rt.height - 1, row))
    const left = Math.max(0, x - r)
    const bottom = Math.max(0, y - r)
    const width = Math.min(rt.width, x + r + 1) - left
    const height = Math.min(rt.height, y + r + 1) - bottom
    const data = new Uint32Array(4 * width * height)
    await readPixelsAsync(
      this.gl,
      left,
      bottom,
      width,
      height,
      data,
      this.gl.RGBA,
      this.gl.FLOAT,
    )
    const cx = x - left
    const cy = y - bottom
    const center = 4 * (cy * width + cx)
    if (!data[center]) return
    const ids = Array.from(data.subarray(center, center + 4), (id) => id - 1)
    if (r && ids.indexOf(focus) > 0) {
      const neighbors = [
        cy * width,
        cy * width + width - 1,
        cx,
        (height - 1) * width + cx,
      ]
      if (neighbors.some((i) => data[i * 4] === focus + 1)) {
        ids.splice(ids.indexOf(focus), 1)
        ids.unshift(focus)
      }
    }
    return ids
  }

  dispose() {}
}
