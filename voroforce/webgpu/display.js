import cell from './cell.wgsl?raw'
import { createComputePipeline } from './compute'
import depthShader from './depth.wgsl?raw'
import shader from './display.wgsl?raw'
import { GpuLattice } from './lattice'
import pick from './pick.wgsl?raw'
import { Picker } from './picking'
import { Posters } from './posters'
import site from './site.wgsl?raw'

class DirectLattice extends GpuLattice {
  reset(refresh, lattice) {
    if (!refresh) return
    if (this.cols !== lattice.cols || this.rows !== lattice.rows) super.reset()
    else this.refreshOrigins = true
    this.cols = lattice.cols
    this.rows = lattice.rows
  }

  originStep(cells, { strength, xFactor = 1, yFactor = 1 }, alpha, decay) {
    const frame = new Float32Array(28)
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

export async function prepareDisplay(config) {
  const { cells: count, media } = config
  const { fastSearch, preset } = config.display.renderer
  const depth = preset === 'depth'
  // History stores one-based cell indices, reserving zero for empty pixels.
  const historyFormat = Math.abs(count) <= 0xffff ? 'rgba16uint' : 'rgba32uint'
  const gpu = await DirectLattice.create((features) => {
    const bc = 'texture-compression-bc'
    const etc = 'texture-compression-etc2'
    const formats = media.compressionFormat === 'ktx' ? [etc, bc] : [bc, etc]
    const format = formats.find((f) => features.has(f))
    if (!format) throw new Error('No supported poster compression format')
    return [format]
  })
  const { device } = gpu
  try {
    const module = device.createShaderModule({ code: cell + site + shader })
    const format = navigator.gpu.getPreferredCanvasFormat()
    const targets = [{ format }, { format: historyFormat }]
    const [prepare, render, picking, post] = await Promise.all([
      device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module, entryPoint: 'prepare' },
      }),
      device.createRenderPipelineAsync({
        layout: 'auto',
        vertex: { module, entryPoint: 'vertex' },
        fragment: {
          module,
          entryPoint: 'fragment',
          constants: {
            fastSearch: Number(fastSearch),
            depth: Number(depth),
            chaos: Number(preset === 'chaos'),
          },
          targets: depth ? [{ format: 'rgba16float' }, targets[1]] : targets,
        },
      }),
      createComputePipeline(device, 'Pick cells', cell + site + pick),
      depth &&
        device.createRenderPipelineAsync({
          layout: 'auto',
          vertex: { module, entryPoint: 'vertex' },
          fragment: {
            module: device.createShaderModule({ code: depthShader }),
            entryPoint: 'fragment',
            targets,
          },
        }),
    ])
    media.compressionFormat = device.features.has('texture-compression-bc')
      ? 'dds'
      : 'ktx'
    return {
      gpu,
      createDisplay: (store) =>
        new GpuDisplay(store, gpu, {
          prepare,
          render,
          picking,
          format,
          historyFormat,
          post,
        }),
    }
  } catch (error) {
    gpu.dispose()
    throw error
  }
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
    this.context.configure({
      device: this.device,
      format: pipelines.format,
      alphaMode: 'opaque',
    })
    this.canvas.dataset.renderer = 'webgpu'
    this.picker = new Picker(this.device, pipelines.picking, this.cells)
    this.posters = new Posters(this.device, store)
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
    this.ids = this.device.createBuffer({ size: n * 4, usage: storage })
    this.cache = this.device.createBuffer({ size: n * 32, usage: storage })
    this.uniforms = new Float32Array(52)
    this.view = this.device.createBuffer({
      size: this.uniforms.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    this.sampler = this.device.createSampler({
      minFilter: 'linear',
      magFilter: 'linear',
    })
    this.resize()
  }

  resize() {
    this.picker.reset()
    this.previousMotion = null
    this.center = null
    const { width, height, pixelRatio } = this.dimensions
    this.canvas.width = Math.max(1, Math.round(width * pixelRatio))
    this.canvas.height = Math.max(1, Math.round(height * pixelRatio))
    this.device.queue.writeBuffer(
      this.ids,
      0,
      Uint32Array.from(this.cells, (c) => c.id),
    )
    this.device.queue.writeBuffer(
      this.cache,
      0,
      new Uint32Array(this.cells.length * 8),
    )
    this.posters.refresh()
    for (const texture of this.targets ?? []) texture.destroy()
    this.targets = [0, 1].map(() =>
      this.device.createTexture({
        size: [this.canvas.width, this.canvas.height],
        format: this.pipelines.historyFormat,
        usage:
          GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
      }),
    )
    this.index = 0
    this.prepareGroups = new Map()
    this.renderGroups = this.targets.map((texture) =>
      this.group(this.pipelines.render, [
        [0, { buffer: this.view }],
        [4, { buffer: this.cache }],
        [5, texture.createView()],
        [6, this.sampler],
        ...this.posters.textures.map((t, i) => [
          7 + i,
          t.createView({ dimension: '2d-array' }),
        ]),
        [10, { buffer: this.posters.resident }],
        [11, { buffer: this.posters.wanted }],
        [12, this.posters.detail.createView()],
      ]),
    )
    if (this.pipelines.post) {
      this.surface?.destroy()
      this.visible?.destroy()
      const target = (format) =>
        this.device.createTexture({
          size: [this.canvas.width, this.canvas.height],
          format,
          usage:
            GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
        })
      this.surface = target('rgba16float')
      this.visible = target(this.pipelines.historyFormat)
      this.postGroups = this.targets.map((t) =>
        this.group(this.pipelines.post, [
          [0, { buffer: this.view }],
          [1, this.surface.createView()],
          [2, t.createView()],
          [3, this.sampler],
        ]),
      )
    }
  }

  group(pipeline, entries) {
    return this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: entries.map(([binding, resource]) => ({ binding, resource })),
    })
  }

  updateView() {
    const { width, height } = this.dimensions
    const { lattice, display } = this.config
    const u = display.scene.main.uniforms
    const scale =
      Math.max(Math.min(width, height), Math.max(width, height) / 2) / 2
    const strength = this.shared.centerForceStrengthMod || 0
    const resolution = Math.sqrt(
      Math.hypot(this.canvas.width, this.canvas.height) / 1500,
    )
    const count = this.cells.length
    const cellScale = Math.sqrt(50000 / count)
    const weightScale = 0.025 * u.fWeightOffsetScaleMod.value
    const x = this.shared.centerForceX || width / 2
    const y = this.shared.centerForceY || height / 2
    this.center ??= [x, y, x, y, strength, strength]
    this.center[0] += (x - this.center[0]) * 0.125
    this.center[1] += (y - this.center[1]) * 0.125
    this.center[2] += (x - this.center[2]) * 0.075
    this.center[3] += (y - this.center[3]) * 0.075
    this.center[4] += (strength - this.center[4]) * 0.125
    this.center[5] += (strength - this.center[5]) * 0.075
    const radius = u.fCenterForceBulgeRadius.value * scale
    const zoom = 0.5 * u.fCenterForceBulgeStrength.value
    this.uniforms.set([
      width,
      height,
      lattice.cols,
      count,
      this.center[0],
      this.center[1],
      this.center[2],
      this.center[3],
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
      this.canvas.width / width,
      this.canvas.height / height,
      0.0075 *
        resolution *
        scale *
        u.fBorderThicknessMod.value *
        (0.5 + 0.5 * cellScale),
      0.155 * resolution * u.fBorderRoundnessMod.value * Math.sqrt(scale / 2),
      ...this.posters.layout,
      Math.max(
        1,
        (16 * resolution * cellScale * u.fPixelSearchRadiusMod.value) / 1.208,
      ),
      performance.now() / 1000,
      u.fRippleMod.value,
      this.debug ? 1 : 0,
      this.posters.detailId,
      display.scene.post.uniforms.fGrayscaleMod?.value ?? 0,
      scale,
      this.posters.feedback ? 1 : 0,
      u.fMediaBboxScale.value,
      9.25 * weightScale * u.fWeightOffsetScaleMediaMod.value,
      (0.95 * u.fBorderSmoothnessMod.value) / (0.875 + 0.125 * cellScale),
      strength,
      radius * this.center[4],
      zoom * this.center[4],
      radius * this.center[5],
      zoom * this.center[5],
    ])
    this.device.queue.writeBuffer(this.view, 0, this.uniforms)
  }

  update() {
    const { encoder, motion } = this.gpu
    if (!encoder || this.gpu.failure) return
    this.posters.update(encoder)
    this.updateView()
    const { prepare, render } = this.pipelines
    if (!this.prepareGroups.has(motion))
      this.prepareGroups.set(
        motion,
        this.group(prepare, [
          [0, { buffer: this.view }],
          [1, { buffer: motion }],
          [2, { buffer: this.ids }],
          [3, { buffer: this.cache }],
        ]),
      )
    // Resolve clicks against the image the user saw, before replacing its site data.
    if (this.previousMotion) {
      this.picker.encode(
        encoder,
        this.visible ?? this.targets[this.index],
        this.previousMotion,
        this.dimensions,
        this.cache,
        this.store.get('controls')?.pinnedPosition?.index,
      )
    }
    this.previousMotion = motion
    const compute = encoder.beginComputePass()
    compute.setPipeline(prepare)
    compute.setBindGroup(0, this.prepareGroups.get(motion))
    compute.dispatchWorkgroups(Math.ceil(this.cells.length / 128))
    compute.end()
    const output = this.targets[1 - this.index]
    const canvas = this.context.getCurrentTexture()
    const draw = (pipeline, group, color, indices) => {
      const pass = encoder.beginRenderPass({
        colorAttachments: [color, indices].map((texture) => ({
          view: texture.createView(),
          loadOp: 'clear',
          storeOp: 'store',
        })),
      })
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, group)
      pass.draw(3)
      pass.end()
    }
    draw(render, this.renderGroups[this.index], this.surface ?? canvas, output)
    // History stays in scene coordinates. Only picks follow the displaced image.
    if (this.visible)
      draw(
        this.pipelines.post,
        this.postGroups[1 - this.index],
        canvas,
        this.visible,
      )
    this.posters.encode(encoder)
    this.device.queue.submit([encoder.finish()])
    this.gpu.encoder = null
    this.picker.submit()
    this.posters.submit()
    this.index = 1 - this.index
  }

  getPositionCellIndices(position) {
    return this.picker.request(position)
  }

  dispose() {
    this.picker.reset()
    this.posters.dispose()
    this.context.unconfigure()
    this.gpu.dispose()
  }
}
