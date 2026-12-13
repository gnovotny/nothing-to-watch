import cell from './cell.wgsl?raw'
import { createComputePipeline, displayFeatures } from './compute'
import depthShader from './depth.wgsl?raw'
import shader from './display.wgsl?raw'
import historyShader from './history.wgsl?raw'
import { IdleLight } from './idle-light'
import junctionShader from './junction.wgsl?raw'
import { GpuLattice } from './lattice'
import { LensSpring } from './lens-spring'
import meshPick from './mesh-pick.wgsl?raw'
import meshShader from './mesh.wgsl?raw'
import { MotionClock } from './motion-clock'
import { MotionQuality, MotionTimer } from './motion-quality'
import packedHistoryShader from './packed-history.wgsl?raw'
import pick from './pick.wgsl?raw'
import { Picker } from './picking'
import { Posters } from './posters'
import presentShader from './present.wgsl?raw'
import profileShader from './profile.wgsl?raw'
import refinement from './refinement.wgsl?raw'
import sceneShader from './scene.wgsl?raw'
import site from './site.wgsl?raw'
import traceShader from './trace.wgsl?raw'
import viewShader from './view.wgsl?raw'
import { Wake, wakeSampling } from './wake'
import wakeShader from './wake.wgsl?raw'

// Keep the repeated ray samples independent of the poster color lookup.
const DEPTH_COLOR = 'rgb10a2unorm'
const DEPTH_EDGE = 'r16float'
const LIGHT_OFFSET = 76
const LENS_SHAPE_OFFSET = LIGHT_OFFSET + 4

// Snap to pairs of canvas pixels to keep the outer sampling grid stable.
function stripStart(center, extent, native, compact) {
  const span = 2 * compact - native
  const start = (center * native) / extent - span / 2
  return Math.min(native - span, Math.max(0, 2 * Math.round(start / 2)))
}

// Aim for at least nine search samples per poster on average. Keep the
// smallest blocks in foveated mode because peripheral samples are farther apart.
function blockGrid({ width, height }, count, foveated) {
  const size = foveated
    ? 2
    : Math.max(
        2,
        Math.min(4, Math.floor(Math.sqrt((width * height) / count) / 3)),
      )
  return {
    width: Math.ceil(width / size),
    height: Math.ceil(height / size),
    size,
  }
}

class DirectLattice extends GpuLattice {
  reset(refresh, lattice) {
    if (!refresh) return
    if (this.cols !== lattice.cols || this.rows !== lattice.rows) super.reset()
    else this.refreshOrigins = true
    this.cols = lattice.cols
    this.rows = lattice.rows
  }

  // The old motion buffers use the previous viewport coordinates. Seed the
  // next step from the new origins before picking can move focus elsewhere.
  rebase(cells) {
    super.reset()
    for (const cell of cells) {
      cell.localX = cell.x = cell.ix
      cell.localY = cell.y = cell.iy
      cell.vx = cell.vy = 0
    }
  }

  originStep(cells, { strength, xFactor = 1, yFactor = 1 }, alpha, decay) {
    const frame = new Float32Array(36)
    frame.set([this.cols, -1])
    frame.set(
      [1, 1 - decay, strength * alpha * xFactor, strength * alpha * yFactor],
      10,
    )
    this.step(cells, frame)
  }

  step(cells, frame) {
    if (this.failure) return
    if (this.refreshOrigins && this.states) {
      const origins = new Float32Array(cells.length * 2)
      for (let i = 0; i < cells.length; i++) {
        origins[i * 2] = cells[i].ix
        origins[i * 2 + 1] = cells[i].iy
      }
      this.device.queue.writeBuffer(this.origins, 0, origins)
    }
    this.refreshOrigins = false
    this.encoder = this.device.createCommandEncoder()
    this.motion = this.encode(this.encoder, cells, frame)
  }
}

// Relative loss of linear spacing against the 50k layout.
function crowding(count, preset) {
  if (preset !== 'minimal' && preset !== 'depth') return 0
  return Math.max(0, 1 - Math.sqrt(50000 / count))
}

// Zero is reserved for empty pixels. Each channel holds a one-based cell ID.
function historyFormats(count) {
  if (count <= 0xff) return ['rgba8uint']
  if (count <= 0xffff) return ['rgba16uint']
  if (count <= 0x3ffff) return ['rgba16uint', 'r8uint']
  return ['rgba32uint']
}

export async function prepareDisplay(config) {
  const { cells: count, media } = config
  const { automatic, search, preset, resolution } = config.display.renderer
  const mesh = config.display.renderer.geometry === 'mesh'
  const depth = preset === 'depth'
  const adaptiveFocus = resolution === 'adaptive-foveated' && (!mesh || depth)
  const fixedFocus = !mesh && resolution === 'foveated'
  const foveated = adaptiveFocus || fixedFocus
  // Resize still decides whether the viewport supports two-pass search.
  // Foveated rendering keeps its per-pixel history across strip changes.
  const blockHistory =
    !mesh &&
    (search === 'blocks' ||
      (search === 'auto' && !foveated && (preset === 'minimal' || depth)))
  // Adaptive mode can use shared search if its compact viewport is large enough.
  const sharedSearch =
    !mesh &&
    (blockHistory ||
      search === 'shared' ||
      (search === 'auto' &&
        !fixedFocus &&
        (preset === 'minimal' || preset === 'chaos' || preset === 'depth')))
  const shareCorners = blockHistory && depth
  const simulated = depth || preset === 'minimal'
  const view = `const foveated = ${foveated};\n${viewShader}${wakeSampling(simulated)}`
  const analyticDepth = depth && config.display.renderer.analyticDepth === true
  // Specialize both stages together. Mesh keeps a full-size surface even
  // with foveated projection. Adaptive scaling can draw into a subregion.
  const traceConstants = depth
    ? {
        fullSurface: Number(
          resolution === 'full' ||
            fixedFocus ||
            (mesh &&
              resolution !== 'adaptive' &&
              resolution !== 'adaptive-browser'),
        ),
      }
    : undefined
  const cellCount = Array.isArray(count) ? count.length : Math.abs(count)
  const density = mesh ? 0 : crowding(cellCount, preset)
  const formats = mesh ? ['r32uint'] : historyFormats(cellCount)
  const history = formats.length === 2 ? packedHistoryShader : historyShader
  // Depth rims need room on both sides of a poster. Aim for the local
  // spacing of a 75k grid, limiting the displacement on very dense grids.
  const focusSpread =
    depth && !mesh
      ? Math.min(1.4, Math.max(0, Math.sqrt(cellCount / 75000) - 1))
      : 0
  // Half strength at 200k, full at 500k. Keep the 100k grid unchanged.
  const previewSpread =
    density > 0
      ? Math.sqrt(Math.min(1, Math.max(0, (cellCount - 100000) / 400000)))
      : 0
  const gpu = await DirectLattice.create(
    displayFeatures(automatic, media.compressionFormat),
    { cell, stride: 4, constants: { focusSpread, previewSpread } },
  )
  const { device } = gpu
  try {
    const module = device.createShaderModule({
      code:
        cell +
        site +
        view +
        sceneShader +
        profileShader +
        (mesh
          ? meshShader
          : `const blockHistory = ${blockHistory};\n${history}${refinement}${shader}${shareCorners ? junctionShader : ''}`),
    })
    const format = navigator.gpu.getPreferredCanvasFormat()
    const coordinates = depth
      ? `${view}${profileShader}const mesh = ${mesh}; const analyticDepth = ${analyticDepth};\n${traceShader}`
      : `${view}fn pickPixel(pixel: vec2u) -> vec2u { return pixel; }`
    const blockFormat = formats.length === 2 ? 'rgba32uint' : formats[0]
    const sceneTargets = (history) => [
      { format: depth ? DEPTH_COLOR : format },
      ...(history ? formats.map((format) => ({ format })) : []),
      ...(depth ? [{ format: DEPTH_EDGE }] : []),
    ]
    const scenePipeline = (entryPoint, targets) =>
      device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: 'vertex' },
        fragment: {
          module,
          entryPoint,
          constants: {
            fastSearch: Number(search === 'fast'),
            depth: Number(depth),
            chaos: Number(preset === 'chaos'),
            crowding: density,
          },
          targets,
        },
      })
    const [
      prepare,
      render,
      coarse,
      refine,
      picking,
      post,
      present,
      blockPicking,
      junction,
      drawCorners,
      wake,
    ] = await Promise.all([
      device.createComputePipelineAsync({
        layout: 'auto',
        compute: {
          module,
          entryPoint: mesh ? 'prepareMesh' : 'prepare',
          constants: mesh ? {} : { depth: Number(depth), crowding: density },
        },
      }),
      mesh
        ? device.createRenderPipelineAsync({
            layout: 'auto',
            vertex: {
              module,
              entryPoint: 'meshVertex',
              constants: { depth: Number(depth) },
            },
            primitive: { topology: 'triangle-strip' },
            fragment: {
              module,
              entryPoint: 'meshFragment',
              constants: {
                depth: Number(depth),
                meshRounding:
                  (config.display.renderer.meshRounding ?? 100) / 100,
              },
              targets: [
                { format: depth ? DEPTH_COLOR : format },
                { format: formats[0] },
                ...(depth ? [{ format: DEPTH_EDGE }] : []),
              ],
            },
          })
        : scenePipeline('fragment', sceneTargets(true)),
      sharedSearch && scenePipeline('coarse', [{ format: blockFormat }]),
      sharedSearch &&
        scenePipeline(
          blockHistory ? 'drawBlocks' : 'refine',
          sceneTargets(!blockHistory),
        ),
      createComputePipeline(
        device,
        'Pick cells',
        cell + site + coordinates + (mesh ? meshPick : history) + pick,
        traceConstants,
      ),
      depth &&
        device.createRenderPipelineAsync({
          layout: 'auto',
          vertex: { module, entryPoint: 'vertex' },
          fragment: {
            module: device.createShaderModule({
              code: coordinates + depthShader,
            }),
            constants: traceConstants,
            entryPoint: 'fragment',
            targets: [{ format }],
          },
        }),
      device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: 'vertex' },
        fragment: {
          module: device.createShaderModule({
            code: view + presentShader,
          }),
          entryPoint: 'present',
          constants: { sharpenFocus: Number(depth && !foveated) },
          targets: [{ format }],
        },
      }),
      blockHistory &&
        createComputePipeline(
          device,
          'Pick cells from blocks',
          `${cell}${site}${coordinates}
        const depth = ${depth};
        const chaos = ${preset === 'chaos'};
        ${refinement}
        fn readHistory(imageIds: texture_2d<u32>, pixel: vec2i) -> vec4u {
          let center = vec2f(pixel) + 0.5;
          return refinePool(imageIds, center, project(center)).indices;
        }
        ${pick}`,
        ),
      shareCorners && scenePipeline('junction', [{ format: 'rgba32uint' }]),
      shareCorners && scenePipeline('drawCorners', sceneTargets(false)),
      simulated &&
        createComputePipeline(device, 'Directional wake', view + wakeShader),
    ])
    if (gpu.failure) throw gpu.failure
    media.compressionFormat = device.features.has('texture-compression-bc')
      ? 'dds'
      : 'ktx'
    return {
      gpu,
      createDisplay: (store) =>
        new GpuDisplay(store, gpu, {
          mesh,
          density,
          wake,
          analyticDepth,
          foveated,
          adaptiveFocus,
          prepare,
          render,
          coarse,
          refine,
          blockFormat,
          junction,
          drawCorners,
          blockPicking,
          picking,
          format,
          historyFormats: formats,
          post,
          present,
        }),
    }
  } catch (error) {
    gpu.dispose()
    throw error
  }
}

// The three strengths are uniform across the frame.
function blendZoom(a, b) {
  const k = Math.min(a, b, 0.1)
  const h = Math.max(k - Math.abs(a - b), 0)
  return Math.max(a, b) + (0.25 * h * h) / Math.max(k, 0.00001)
}

class GpuDisplay {
  constructor(store, gpu, pipelines) {
    this.gpu = gpu
    this.device = gpu.device
    this.pipelines = pipelines
    this.store = store
    this.cells = store.get('cells')
    this.config = store.get('config')
    this.dimensions = store.get('dimensions')
    this.shared = store.get('sharedData')
    this.canvas = store.get('canvas')
    this.context = this.canvas.getContext('webgpu')
    if (!this.context) throw new Error('WebGPU canvas unavailable')
    this.context.configure({
      device: this.device,
      format: pipelines.format,
      alphaMode: 'opaque',
    })
    this.canvas.dataset.renderer = 'webgpu'
    this.picker = new Picker(this.device, pipelines.picking, this.cells)
    this.scene = {
      initDev: () => {
        this.debug = true
      },
      stopDev: () => {
        this.debug = false
      },
    }
    const n = this.cells.length
    const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
    this.siteState = this.device.createBuffer({ size: n * 8, usage: storage })
    this.cache = this.device.createBuffer({
      size: n * 32,
      usage: GPUBufferUsage.STORAGE,
    })
    this.previousCenter = new Float64Array(10)
    this.renderCenter = new Float64Array(10)
    this.uniforms = new Float32Array(LENS_SHAPE_OFFSET + 4)
    this.uniforms.fill(-1, 68, LIGHT_OFFSET)
    this.view = this.device.createBuffer({
      size: this.uniforms.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    // The focused site produces the final vec4 of View on the GPU.
    this.lensShape = this.device.createBuffer({
      size: 16,
      usage: storage | GPUBufferUsage.COPY_SRC,
    })
    this.sampler = this.device.createSampler({
      minFilter: 'linear',
      magFilter: 'linear',
    })
    this.posters = new Posters(this.device, store, !!pipelines.post)
    try {
      this.resize()
    } catch (error) {
      this.posters.dispose()
      throw error
    }
  }

  resize() {
    this.picker.reset()
    this.previousMotion = null
    const preset = this.config.display.renderer.preset
    if (preset === 'minimal' || preset === 'depth')
      this.idleLight = new IdleLight()
    this.clock = new MotionClock()
    this.center = null
    this.strip = [0, 0]
    const { width, height, pixelRatio } = this.dimensions
    this.lensScale =
      Math.max(Math.min(width, height), Math.max(width, height) / 2) / 2
    this.wake?.destroy()
    this.wakeBindings = []
    if (this.pipelines.wake) {
      this.lens = new LensSpring()
      this.device.queue.writeBuffer(
        this.lensShape,
        0,
        this.uniforms.subarray(LENS_SHAPE_OFFSET),
      )
      this.wake = new Wake(
        this.device,
        this.pipelines.wake,
        width,
        height,
        this.view,
      )
      this.wakeBindings = [
        [14, this.wake.view],
        [15, this.sampler],
      ]
    }
    this.canvas.width = Math.max(1, Math.round(width * pixelRatio))
    this.canvas.height = Math.max(1, Math.round(height * pixelRatio))
    const pixels = this.canvas.width * this.canvas.height
    const { resolution, search } = this.config.display.renderer
    // Browser scaling changes the backing size during motion. Projection,
    // history and picking still use the fixed native pixel grid.
    const large = pixels >= 3840 * 2160
    const autoMotion = !this.pipelines.mesh && pixels >= 2560 * 1440
    const browser =
      resolution === 'adaptive-browser' ||
      (autoMotion && (resolution == null || resolution === 'auto'))
    this.nativeFrame = browser
      ? { width: this.canvas.width, height: this.canvas.height }
      : this.canvas
    // Native detail over the middle third of each axis, half density outside.
    const { adaptiveFocus } = this.pipelines
    this.foveatedFrame =
      this.pipelines.foveated && !adaptiveFocus
        ? {
            width: Math.ceil((this.canvas.width * 2) / 3),
            height: Math.ceil((this.canvas.height * 2) / 3),
          }
        : null
    this.sceneSize = this.foveatedFrame ?? this.nativeFrame
    const adaptive =
      !this.foveatedFrame &&
      (adaptiveFocus ||
        resolution === 'adaptive' ||
        browser ||
        (autoMotion && resolution !== 'full'))
    const scale = large ? 2 / 3 : 0.75
    const scaled = (factor) => ({
      width: Math.max(1, Math.round(this.canvas.width * factor)),
      height: Math.max(1, Math.round(this.canvas.height * factor)),
    })
    // The center stays at native density. Each pair of pixels outside
    // the strip shares one sample. Keep the focus square on wide displays.
    const compact = (fraction) => {
      const span = Math.min(this.canvas.width, this.canvas.height) * fraction
      return {
        width: Math.ceil((this.canvas.width + span) / 2),
        height: Math.ceil((this.canvas.height + span) / 2),
      }
    }
    this.motionFrame = adaptiveFocus
      ? compact(0.34)
      : adaptive
        ? scaled(scale)
        : null
    this.moving = false
    this.quality = null
    this.frame = this.sceneSize
    // At 4K, Depth can miss frames while accelerating. Enter reduced
    // resolution sooner and wait out brief pauses before restoring detail.
    this.motionThresholds =
      large && this.pipelines.post
        ? { speed: 0.5, enter: 1, exit: 5 }
        : { speed: 0.7, enter: 3, exit: 1 }
    this.transitionFrames = 0
    this.reduced?.destroy()
    this.reduced = this.presentGroup = null
    // SiteState pairs a poster ID with an initially zero focus weight.
    // The prepare pass overwrites every field of the larger drawing cache.
    const state = new Uint32Array(this.cells.length * 2)
    for (let i = 0; i < this.cells.length; i++) state[2 * i] = this.cells[i].id
    this.device.queue.writeBuffer(this.siteState, 0, state)
    this.posters.refresh()
    this.picker.pipeline = this.pipelines.picking
    // In block mode both grids belong to targets and are released below.
    if (!this.blockFrames) this.blocks?.destroy()
    this.extras?.destroy()
    this.extras = null
    this.blockFrames = null
    this.blocks = this.coarseGroup = this.refineGroup = null
    this.grids = new Map()
    this.grid = null
    this.warmup = 0
    for (const texture of this.targets?.flat() ?? []) texture.destroy()
    this.targets = Array.from({ length: this.pipelines.mesh ? 1 : 2 }, () =>
      this.pipelines.historyFormats.map((format) => this.target(format)),
    )
    this.index = 0
    this.prepareGroups = new Map()
    const { render, coarse } = this.pipelines
    this.renderGroups = this.targets.map((target) =>
      this.sceneGroup(render, this.pipelines.mesh ? [] : target),
    )
    // Compact history pays off at 720p with at least 14 pixels per site.
    // Keep the existing gate for per-pixel history and foveated sampling.
    const minimumPixels =
      this.pipelines.blockPicking && !this.pipelines.foveated
        ? Math.max(1280 * 720, 14 * this.cells.length)
        : Math.max(1920 * 1080, 20 * this.cells.length)
    const enoughPixels = ({ width, height }) => width * height >= minimumPixels
    const forced = search === 'shared' || search === 'blocks'
    // Foveated Depth still uses per-pixel history and retains its 4K gate.
    const foveatedDepth = this.pipelines.post && this.pipelines.foveated
    const shared =
      coarse &&
      (forced ||
        ((!foveatedDepth || large) &&
          enoughPixels(this.motionFrame ?? this.sceneSize)))
    // A canvas can take the reduced draw directly only when no native
    // history attachments share that render pass.
    this.browserScale =
      browser &&
      !!(this.pipelines.post || (shared && this.pipelines.blockPicking))
    const frames = [this.sceneSize]
    if (adaptive) {
      frames.push(this.motionFrame)
      const lower = adaptiveFocus ? compact(0.24) : scaled(scale * 0.75)
      // Preserve the extra motion fallback that sub-4K Depth had in
      // single-pass mode, even when it drops below the entry threshold.
      if (
        !shared ||
        forced ||
        (this.pipelines.post && !large) ||
        enoughPixels(lower)
      )
        frames.push(lower)
      this.quality = new MotionQuality(frames)
      if (this.device.features.has('timestamp-query'))
        this.timer ??= new MotionTimer(this.device)
    }
    if (shared) {
      for (const frame of frames) {
        this.grids.set(
          frame,
          blockGrid(
            frame,
            this.cells.length,
            this.pipelines.foveated && frame !== this.nativeFrame,
          ),
        )
      }
      // Let full-resolution history settle after creation or resize.
      this.warmup = 12
    }
    this.pickBindings = [{ binding: 0, resource: { buffer: this.view } }]
    if (this.pipelines.post) {
      this.colors?.destroy()
      this.edges?.destroy()
      this.colors = this.target(DEPTH_COLOR)
      this.edges = this.target(DEPTH_EDGE)
      const edges = this.edges.createView()
      this.postGroup = this.group(this.pipelines.post, [
        [0, { buffer: this.view }],
        [1, edges],
        [2, this.sampler],
        [3, this.colors.createView()],
        ...this.wakeBindings,
      ])
      this.pickBindings.push(
        { binding: 1, resource: edges },
        { binding: 2, resource: this.sampler },
      )
    }
  }

  sceneGroup(pipeline, [texture, highBits]) {
    const inputs = [
      [0, { buffer: this.view }],
      [4, { buffer: this.cache }],
      ...(texture ? [[5, texture.createView()]] : []),
      ...(highBits ? [[9, highBits.createView()]] : []),
    ]
    if (!this.pipelines.mesh) inputs.push(...this.wakeBindings)
    if (pipeline === this.pipelines.coarse) return this.group(pipeline, inputs)
    if (pipeline === this.pipelines.drawCorners)
      inputs.push([13, this.extras.createView()])
    return this.group(pipeline, [
      ...inputs,
      [6, this.sampler],
      ...this.posters.textures.map((t, i) => [
        7 + i,
        t.createView({ dimension: '2d-array' }),
      ]),
      [10, { buffer: this.posters.resident }],
      [11, { buffer: this.posters.wanted }],
      [12, this.posters.detail.createView({ dimension: '2d-array' })],
    ])
  }

  startSharedSearch() {
    // Picking and coarse search finish reading history before refinement
    // overwrites it. Only the single-pass warmup needs two separate targets.
    for (const texture of this.targets[1 - this.index]) texture.destroy()
    this.targets = [this.targets[this.index]]
    this.index = 0
    this.renderGroups = null

    const { coarse, refine, blockFormat } = this.pipelines
    // Smaller viewports can require more blocks if the block size drops.
    const grids = [...this.grids.values()]
    this.blocks = this.target(blockFormat, {
      width: Math.max(...grids.map((grid) => grid.width)),
      height: Math.max(...grids.map((grid) => grid.height)),
    })
    this.coarseGroup = this.sceneGroup(coarse, this.targets[0])
    this.refineGroup = this.sceneGroup(refine, [this.blocks])
  }

  // The first coarse draw uses the populated full-resolution history.
  // Thereafter alternate two small grids and reconstruct IDs only for picks.
  useBlockHistory() {
    const {
      coarse,
      refine,
      blockFormat,
      blockPicking,
      historyFormats,
      junction,
      drawCorners,
    } = this.pipelines
    for (const texture of this.targets[0]) texture.destroy()
    this.targets = [[this.blocks], [this.target(blockFormat, this.blocks)]]
    // A corner belongs to four blocks. Share their union only when enough
    // pixels reuse it to offset the extra pass. Smaller motion grids bypass it.
    const grids = [...this.grids.values()].filter((grid) => grid.size >= 3)
    if (junction && grids.length)
      this.extras = this.target('rgba32uint', {
        width: Math.max(...grids.map((grid) => grid.width)) + 1,
        height: Math.max(...grids.map((grid) => grid.height)) + 1,
      })
    this.blockFrames = this.targets.map(([texture]) => ({
      // Packed warmup history needs binding 9. The block path reads only
      // binding 5, so both can point at the same read-only texture now.
      coarse: this.sceneGroup(
        coarse,
        historyFormats.length === 2 ? [texture, texture] : [texture],
      ),
      refine: this.sceneGroup(refine, [texture]),
      junction:
        this.extras &&
        this.group(junction, [
          [0, { buffer: this.view }],
          [5, texture.createView()],
        ]),
      corners: this.extras && this.sceneGroup(drawCorners, [texture]),
    }))
    this.picker.pipeline = blockPicking
    for (const [binding, resource] of this.wakeBindings)
      this.pickBindings.push({ binding, resource })
    this.coarseGroup = this.refineGroup = null
  }

  target(format, size = this.sceneSize) {
    return this.device.createTexture({
      size: [size.width, size.height],
      format,
      usage:
        GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    })
  }

  nextFrame() {
    if (this.foveatedFrame) return this.outputFrame(this.foveatedFrame)
    if (!this.motionFrame) return this.nativeFrame
    // Wait for compact history before shrinking a single-pass color target.
    if (this.browserScale && !this.pipelines.post && !this.blocks)
      return this.nativeFrame
    const controls = this.store.get('controls')
    const speed = controls?.pointer.speedScale ?? 0
    if (this.debug || controls?.isDetached()) {
      this.transitionFrames = 0
      this.moving = false
      return this.nativeFrame
    }

    // Speed already averages ten frames. Require consecutive samples on
    // the opposite side of the threshold before changing resolution.
    const moving = this.moving
    const thresholds = this.motionThresholds
    const change = moving ? speed < 0.35 : speed >= thresholds.speed
    this.transitionFrames = change
      ? this.transitionFrames + this.clock.steps
      : 0
    const required = moving ? thresholds.exit : thresholds.enter
    if (this.transitionFrames >= required) {
      this.transitionFrames = 0
      this.moving = !moving
    }
    const frame = this.moving ? this.quality.frame : this.nativeFrame
    return this.browserScale || frame === this.nativeFrame
      ? frame
      : this.outputFrame(frame)
  }

  outputFrame(frame) {
    // Depth writes its final color in a separate pass, so it can use a
    // smaller target. Other presets share a pass with full-size history.
    if (!this.reduced) {
      this.reduced = this.target(
        this.pipelines.format,
        this.pipelines.post ? (this.motionFrame ?? frame) : this.sceneSize,
      )
      this.presentGroup = this.group(this.pipelines.present, [
        [0, { buffer: this.view }],
        [1, this.reduced.createView()],
        [2, this.sampler],
      ])
    }
    return frame
  }

  group(pipeline, entries) {
    return this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: entries.map(([binding, resource]) => ({ binding, resource })),
    })
  }

  finishStep(more) {
    const { width, height } = this.dimensions
    const x = this.shared.centerForceX || width / 2
    const y = this.shared.centerForceY || height / 2
    const strength = this.shared.centerForceStrengthMod || 0
    this.center ??= [x, y, x, y, strength, strength, x, y, strength, 0]
    const controls = this.store.get('controls')
    this.idleLight?.step(
      this.cells.focusedIndex,
      this.cells.selectedIndex != null,
      controls?.pointer,
    )
    if (this.lens) {
      const preview =
        this.cells.selectedIndex == null && !controls?.isDetached()
      this.lens.approach(
        preview ? controls?.rawPosition : null,
        this.lensScale,
        this.cells.focused?.weight,
      )
      const pair = preview ? controls?.pointer?.indices : null
      this.lens.transfer(
        x,
        y,
        pair && this.cells[pair[0]],
        pair && this.cells[pair[1]],
        this.config.display.scene.main.uniforms.fBaseXDistScale.value || 1.5,
      )
      this.lens.step(
        x - this.center[6],
        y - this.center[7],
        this.lensScale,
        this.cells.selectedIndex == null ? this.shared.breathOffset : 0,
      )
    }
    this.previousCenter.set(this.center)
    this.center[0] += (x - this.center[0]) * 0.125
    this.center[1] += (y - this.center[1]) * 0.125
    this.center[2] += (x - this.center[2]) * 0.075
    this.center[3] += (y - this.center[3]) * 0.075
    this.center[4] += (strength - this.center[4]) * 0.125
    this.center[5] += (strength - this.center[5]) * 0.075
    this.center[6] = x
    this.center[7] = y
    this.center[8] = strength
    this.center[9] = this.shared.selectionLift ?? 0

    if (more && this.gpu.encoder) {
      // Submit before the next step writes new parameters to the same buffer.
      this.flushPicks()
      this.device.queue.submit([this.gpu.encoder.finish()])
      this.gpu.encoder = null
    }
  }

  updateView(frame) {
    const { width, height } = this.dimensions
    const { lattice, display } = this.config
    const u = display.scene.main.uniforms
    const scale = this.lensScale
    const resolution = Math.sqrt(
      Math.hypot(this.nativeFrame.width, this.nativeFrame.height) / 1500,
    )
    const count = this.cells.length
    const cellScale = Math.sqrt(50000 / count)
    const weightScale = 0.025 * u.fWeightOffsetScaleMod.value
    const { ahead, steps } = this.clock
    const center = this.renderCenter
    for (let i = 0; i < center.length; i++)
      center[i] =
        this.center[i] + (this.previousCenter[i] - this.center[i]) * ahead
    const x = center[6]
    const y = center[7]
    const strength = center[8]
    const lift = center[9]
    const { density } = this.pipelines
    // Spread the shoulder without increasing central zoom. Select already
    // covers more of the viewport, so bound the extra reach in CSS pixels.
    const baseRadius = u.fCenterForceBulgeRadius.value
    const radius =
      (baseRadius + 0.5 * density * Math.min(baseRadius, 0.8)) * scale
    const zoom = 0.5 * u.fCenterForceBulgeStrength.value
    // Bound both trails even when the pointer jumps across the canvas.
    // The short trail steers the shoulder, the longer one carries a turn.
    const dragX = x - center[0]
    const dragY = y - center[1]
    const tailX = x - center[2]
    const tailY = y - center[3]
    const dragLength = Math.hypot(dragX, dragY, scale * 0.2)
    const tailLength = Math.hypot(tailX, tailY, scale * 0.4)
    const previousStrip = this.strip
    if (this.pipelines.foveated) {
      // The Depth lens follows 85% of the distance from center to pointer.
      const follow =
        this.pipelines.post && this.pipelines.adaptiveFocus ? 0.85 : 1
      this.strip = [
        stripStart(
          width / 2 + (x - width / 2) * follow,
          width,
          this.nativeFrame.width,
          frame.width,
        ),
        stripStart(
          height / 2 + (y - height / 2) * follow,
          height,
          this.nativeFrame.height,
          frame.height,
        ),
      ]
    }
    const previousBlockSize = this.blockFrames ? this.grid.size : 1
    this.grid = this.grids.get(frame)
    const blockSize = this.grid?.size ?? 1
    const lens = this.lens
    const handoff = lens
      ? lens.handoff + ahead * (lens.previousHandoff - lens.handoff)
      : 0
    const magnification = blendZoom(
      blendZoom(zoom * strength, zoom * center[4]),
      zoom * center[5],
    )
    this.uniforms.set([
      width,
      height,
      lattice.cols,
      count,
      dragX / dragLength,
      dragY / dragLength,
      tailX / tailLength,
      tailY / tailLength,
      x,
      y,
      radius * strength,
      zoom * strength,
      this.cells.focusedIndex ?? -1,
      this.cells.focused?.weight ?? 0,
      weightScale * scale * scale,
      u.fBaseXDistScale.value || 1.5,
      ...u.fBaseColor.value,
      u.fUnweightedEffectMod.value,
      this.nativeFrame.width / width,
      this.nativeFrame.height / height,
      0.0075 *
        resolution *
        scale *
        u.fBorderThicknessMod.value *
        (0.5 + 0.5 * cellScale),
      0.155 * resolution * u.fBorderRoundnessMod.value * Math.sqrt(scale / 2),
      ...this.posters.layout,
      Math.max(
        1,
        (16 *
          resolution *
          cellScale *
          u.fPixelSearchRadiusMod.value *
          (this.pipelines.foveated
            ? this.nativeFrame.width
            : this.frame.width)) /
          (1.208 * this.nativeFrame.width),
      ),
      1 / previousBlockSize,
      u.fRippleMod.value,
      this.debug ? 1 : 0,
      this.posters.detailIds[0],
      display.scene.post.uniforms.fGrayscaleMod?.value ?? 0,
      scale,
      this.posters.feedback ? 1 : 0,
      u.fMediaBboxScale.value,
      9.25 * weightScale * u.fWeightOffsetScaleMediaMod.value,
      (0.95 * u.fBorderSmoothnessMod.value) / (0.875 + 0.125 * cellScale),
      // In Minimal Select, let the Voronoi fit settle to neutral. Switching
      // the fitted cell across a border otherwise tilts the whole grid.
      // Mesh uses this force for its main projection and still needs it.
      !this.pipelines.mesh &&
      display.renderer.preset === 'minimal' &&
      this.cells.selectedIndex != null
        ? 0
        : strength *
          (1 + lift) *
          (this.pipelines.mesh ? 1 + 0.06 * handoff : 1),
      lens ? lens.leadX + ahead * (lens.previousLeadX - lens.leadX) : 0,
      lens ? lens.leadY + ahead * (lens.previousLeadY - lens.leadY) : 0,
      // Share a little extra magnification across the gap without changing
      // either site's weight or delaying the actual focus change.
      radius *
        (0.7 * strength + 0.2 * center[4] + 0.1 * center[5]) *
        (1 + 0.06 * handoff),
      // Apply lift to projected scale, which is 1 / (1 - zoom).
      Math.min(0.9, (magnification * (1 + 0.08 * handoff) + lift) / (1 + lift)),
      frame.width,
      frame.height,
      this.frame.width,
      this.frame.height,
      ...this.strip,
      ...previousStrip,
      this.grid?.width ?? 0,
      this.grid?.height ?? 0,
      blockSize,
      1 / blockSize,
      ahead,
      0.9 ** steps,
      lens ? lens.x - ahead * lens.vx : 0,
      lens ? lens.y - ahead * lens.vy : 0,
    ])
    this.uniforms.set(this.posters.extraDetailIds, 68)
    const light = this.idleLight
    if (light) {
      this.uniforms[LIGHT_OFFSET] = light.x
      this.uniforms[LIGHT_OFFSET + 1] = light.y
      this.uniforms[LIGHT_OFFSET + 2] = light.intensity
      this.uniforms[LIGHT_OFFSET + 3] = 2.5 / scale
    }
    this.device.queue.writeBuffer(this.view, 0, this.uniforms)
  }

  updateLens(encoder) {
    encoder.copyBufferToBuffer(
      this.lensShape,
      0,
      this.view,
      LENS_SHAPE_OFFSET * 4,
      16,
    )
    this.wake.encode(
      encoder,
      this.renderCenter[6],
      this.renderCenter[7],
      this.dimensions.width,
      this.dimensions.height,
      performance.now() / 1000,
      this.config.display.scene.main.uniforms.fRippleMod.value > 0.01,
      this.cells.selectedIndex != null,
    )
  }

  update() {
    const { motion } = this.gpu
    if (!motion || this.gpu.failure) return
    const encoder = this.gpu.encoder ?? this.device.createCommandEncoder()
    this.posters.update(encoder)
    const frame = this.nextFrame()
    // Controls can request focus synchronously during this tick. Submit it
    // before replacing the displayed frame's projection and site data.
    this.flushPicks()
    this.updateView(frame)
    const { prepare, render, coarse, refine, junction, drawCorners } =
      this.pipelines
    if (!this.prepareGroups.has(motion))
      this.prepareGroups.set(
        motion,
        this.group(prepare, [
          [0, { buffer: this.view }],
          [1, { buffer: motion }],
          [2, { buffer: this.siteState }],
          [3, { buffer: this.cache }],
          [16, { buffer: this.lensShape }],
          ...(this.pipelines.mesh ? this.wakeBindings : []),
        ]),
      )
    this.previousMotion = motion
    // Time preparation through the final canvas draw on feedback frames only.
    const quality = this.moving && this.posters.feedback && this.quality
    const timer = quality ? this.timer : null
    // Mesh projects corners during preparation, using the last completed
    // fit. Voronoi projects in the draw pass and can use this frame's fit.
    if (this.pipelines.mesh) this.updateLens(encoder)
    const compute = encoder.beginComputePass({ timestampWrites: timer?.start })
    compute.setPipeline(prepare)
    compute.setBindGroup(0, this.prepareGroups.get(motion))
    compute.dispatchWorkgroups(Math.ceil(this.cells.length / 128))
    compute.end()
    if (!this.pipelines.mesh && this.lens) this.updateLens(encoder)
    const shared = !!this.blocks
    const next = this.targets.length === 1 ? 0 : 1 - this.index
    const compact = shared && !!this.pipelines.blockPicking
    const output = compact ? [] : this.targets[next]
    if (this.browserScale) {
      if (this.canvas.width !== frame.width) this.canvas.width = frame.width
      if (this.canvas.height !== frame.height) this.canvas.height = frame.height
    }
    const canvas = this.context.getCurrentTexture()
    const color =
      this.browserScale || frame === this.nativeFrame ? canvas : this.reduced
    const upscaled = color !== canvas
    const finishTiming = upscaled ? timer?.present : timer?.end
    const draw = (pipeline, group, ...targets) => {
      const pass = encoder.beginRenderPass({
        timestampWrites: targets[0] === canvas ? finishTiming : undefined,
        colorAttachments: targets.map((texture) => ({
          view: texture.createView(),
          loadOp: 'clear',
          storeOp: 'store',
        })),
      })
      if (pipeline === coarse)
        pass.setViewport(0, 0, this.grid.width, this.grid.height, 0, 1)
      else if (pipeline === junction)
        pass.setViewport(0, 0, this.grid.width + 1, this.grid.height + 1, 0, 1)
      // Mesh triangles cannot bend across a strip boundary. Keep their
      // rasterization native and compress only the Depth post pass.
      else if (
        frame !== this.nativeFrame &&
        targets[0] !== canvas &&
        !(this.pipelines.mesh && this.pipelines.foveated && pipeline === render)
      )
        pass.setViewport(0, 0, frame.width, frame.height, 0, 1)
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, group)
      if (
        pipeline === render ||
        pipeline === refine ||
        pipeline === drawCorners
      )
        pass.setBindGroup(1, this.posters.highGroup(pipeline))
      if (this.pipelines.mesh && pipeline === render)
        pass.draw(4, this.cells.length)
      else pass.draw(3)
      pass.end()
    }
    if (shared)
      draw(
        coarse,
        this.blockFrames?.[this.index].coarse ?? this.coarseGroup,
        this.blockFrames ? this.targets[next][0] : this.blocks,
      )
    const blocks = this.blockFrames?.[next]
    const corners = this.extras && this.grid.size >= 3
    if (corners) draw(junction, blocks.junction, this.extras)
    const scene = corners ? drawCorners : shared ? refine : render
    const group = corners
      ? blocks.corners
      : shared
        ? (blocks?.refine ?? this.refineGroup)
        : this.renderGroups[this.index]
    if (this.pipelines.post) {
      draw(scene, group, this.colors, ...output, this.edges)
      draw(this.pipelines.post, this.postGroup, color)
    } else draw(scene, group, color, ...output)
    if (upscaled) draw(this.pipelines.present, this.presentGroup, canvas)
    this.posters.encode(encoder)
    // Piggyback on the existing six-frame feedback readback. A callback
    // from before a resize can only affect the old quality controller.
    timer?.resolve(encoder, this.posters.staging, upscaled)
    const start = quality && performance.now()
    this.device.queue.submit([encoder.finish()])
    this.gpu.encoder = null
    this.posters.submit(
      quality
        ? (data) => {
            const timing = timer?.read(data, upscaled)
            quality.sample(
              performance.now() - start,
              timing?.gpuMs,
              timing?.upscaleMs,
            )
          }
        : undefined,
    )
    this.frame = frame
    this.index = next
    if (compact && !this.blockFrames) this.useBlockHistory()
    if (this.warmup > 0 && --this.warmup === 0) this.startSharedSearch()
    // Requests made before the first draw have no earlier frame to sample.
    if (this.picker.requests.length) this.flushPicks()
  }

  flushPicks = () => {
    if (!this.picker.requests.length || !this.previousMotion) return
    if (this.gpu.failure) return this.picker.reset()
    const encoder = this.device.createCommandEncoder()
    this.picker.encode(
      encoder,
      this.targets[this.index],
      this.previousMotion,
      this.dimensions,
      this.nativeFrame,
      this.cache,
      this.store.get('controls')?.pinnedPosition?.index,
      this.pickBindings,
    )
    this.device.queue.submit([encoder.finish()])
    this.picker.submit()
  }

  getPositionCellIndices(position) {
    // Batch adjacent requests without waiting for another animation frame.
    if (this.gpu.failure) return Promise.resolve(null)
    if (this.previousMotion && !this.picker.requests.length)
      queueMicrotask(this.flushPicks)
    return this.picker.request(position)
  }

  dispose() {
    this.picker.reset()
    this.wake?.destroy()
    this.posters.dispose()
    this.context.unconfigure()
    this.gpu.dispose()
  }
}
