import { MotionTimer } from './motion-quality'

const PAGE_COUNT = 8
const IDLE_SAMPLES = 50
const STARTUP_FRAMES = 60

// Zero is missing. Subtracting one leaves the page and slice in separate
// 16-bit halves so the shader can address a poster without division.
function address(page, slice) {
  return (page << 16) + slice + 1
}

export class Posters {
  constructor(device, store, depth = false) {
    this.device = device
    this.depth = depth
    // Depth hides most distant posters behind their frames.
    this.warmPages = depth ? 1 : 2
    this.loader = store.get('loader')
    this.cells = store.get('cells')
    this.config = store.get('config')
    this.versions = this.config.media.versions.slice(0, 3)
    this.layout = []
    let offset = 0
    for (const { cols, rows, layers } of this.versions) {
      this.layout.push(cols, rows, layers, offset)
      offset += layers
    }
    this.high = this.versions[2]
    this.highOffset = offset - this.high.layers
    this.textures = this.versions.slice(0, 2).map((v) => this.atlas(v))
    this.pageSize = Math.ceil(this.high.layers / PAGE_COUNT)
    this.pages = []
    this.layers = []
    this.sample = 0
    this.lastUsed = new Uint32Array(this.high.layers)
    this.resident = device.createBuffer({
      size: offset * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    })
    // One bit per atlas layer. Sampling is asynchronous and may skip frames.
    const size = 4 * Math.ceil(offset / 32)
    this.wanted = device.createBuffer({
      size,
      usage:
        GPUBufferUsage.STORAGE |
        GPUBufferUsage.COPY_SRC |
        GPUBufferUsage.COPY_DST,
    })
    // Reserve timestamps ahead of the poster bits for motion samples.
    this.feedbackOffset = device.features.has('timestamp-query')
      ? MotionTimer.bytes
      : 0
    this.staging = device.createBuffer({
      size: size + this.feedbackOffset,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
    this.frame = 0
    this.single = this.config.media.versions[3]
    this.minimal = this.config.display?.renderer?.preset === 'minimal'
    const layers = depth ? 5 : this.minimal ? 9 : 1
    this.detailIds = new Int32Array(this.single ? layers : 1).fill(-1)
    this.extraDetailIds = this.detailIds.subarray(1)
    this.detail = device.createTexture({
      size: [
        this.single?.tileWidth ?? 1,
        this.single?.tileHeight ?? 1,
        this.detailIds.length,
      ],
      format: 'rgba8unorm',
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.RENDER_ATTACHMENT,
    })
    this.loader.addEventListener('mediaLayerLoaded', this.upload)
    if (this.config.media.preload === 'v0')
      this.loader.preloadAllMediaLayersVersion0()
    else this.loader.preloadFirstMediaLayerAllGridVersions()
  }

  atlas(version, count = version.layers) {
    const { width, height } = version
    return this.device.createTexture({
      size: [width, height, count],
      format: this.device.features.has('texture-compression-etc2')
        ? 'etc2-rgb8unorm'
        : 'bc1-rgba-unorm',
      usage:
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST |
        (version === this.high ? GPUTextureUsage.COPY_SRC : 0),
    })
  }

  highGroup(pipeline) {
    // Auto layouts belong to the pipeline that created them.
    if (this.highPipeline !== pipeline) {
      this.highPipeline = pipeline
      this.group = null
    }
    // Unused bindings alias a valid view. Only published slots are sampled.
    this.group ??= this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(1),
      entries: Array.from({ length: PAGE_COUNT }, (_, binding) => ({
        binding,
        resource: (this.pages[binding] ?? this.textures[0]).createView({
          dimension: '2d-array',
        }),
      })),
    })
    return this.group
  }

  upload = ({ data: { versionIndex, layerIndex, bytes } }) => {
    let texture = this.textures[versionIndex]
    let page = 0
    let slice = layerIndex
    if (versionIndex === 2) {
      this.lastUsed[layerIndex] = this.sample
      let slot = this.layers.indexOf(layerIndex)
      if (slot < 0) slot = this.layers.indexOf(-1)
      if (slot < 0) slot = this.layers.length
      this.layers[slot] = layerIndex
      page = Math.floor(slot / this.pageSize)
      slice = slot % this.pageSize
      if (!this.pages[page]) {
        const remaining = this.high.layers - slot
        this.pages.push(
          this.atlas(this.high, Math.min(this.pageSize, remaining)),
        )
        this.group = null
      }
      texture = this.pages[page]
    }
    if (!texture) return
    const { width, height } = texture
    this.device.queue.writeTexture(
      { texture, origin: [0, 0, slice] },
      bytes,
      { bytesPerRow: width * 2 },
      [width, height, 1],
    )
    const offset = this.layout[versionIndex * 4 + 3] + layerIndex
    this.device.queue.writeBuffer(
      this.resident,
      offset * 4,
      new Uint32Array([address(page, slice)]),
    )
  }

  startupLayers(requested, frame) {
    // Depth briefly exposes distant artwork as the initial grid expands.
    // During a burst, keep the focus and its neighbors. The GPU reports
    // any layers still visible on the next feedback pass.
    if (
      !this.depth ||
      frame > STARTUP_FRAMES ||
      requested.length <= this.detailIds.length
    )
      return requested
    if (!this.cells.focused) return []
    const { cols, rows, layers } = this.high
    const nearby = this.detailTargets().map(
      (id) => Math.floor(id / (cols * rows)) % layers,
    )
    return requested.filter((layer) => nearby.includes(layer))
  }

  trackHigh(requested) {
    this.sample++
    for (const layer of requested) this.lastUsed[layer] = this.sample
    if (this.pages.length <= this.warmPages) return

    // Only evict when an entire page can be released. Spread large drops
    // in demand across feedback frames and leave space for new arrivals.
    const end = (this.pages.length - 1) * this.pageSize
    const keep = end - Math.ceil(this.pageSize / 2)
    const ranked = this.layers.filter((layer) => layer >= 0)
    ranked.sort((a, b) => this.lastUsed[b] - this.lastUsed[a])
    if (
      ranked.length > keep &&
      this.sample - this.lastUsed[ranked[keep]] < IDLE_SAMPLES
    )
      return

    for (const layer of ranked.slice(keep)) {
      this.loader.releaseMediaLayer(2, layer)
      this.layers[this.layers.indexOf(layer)] = -1
    }

    const page = this.pages.pop()
    const encoder = this.device.createCommandEncoder()
    for (let i = end; i < this.layers.length; i++) {
      const layer = this.layers[i]
      if (layer < 0) continue
      const slot = this.layers.indexOf(-1)
      encoder.copyTextureToTexture(
        { texture: page, origin: [0, 0, i - end] },
        {
          texture: this.pages[Math.floor(slot / this.pageSize)],
          origin: [0, 0, slot % this.pageSize],
        },
        [this.high.width, this.high.height, 1],
      )
      this.layers[slot] = layer
    }
    this.layers.length = end
    this.device.queue.submit([encoder.finish()])
    // Publish the new slot table after the copies and before the next draw.
    const slots = new Uint32Array(this.high.layers)
    this.layers.forEach((layer, slot) => {
      if (layer >= 0)
        slots[layer] = address(
          Math.floor(slot / this.pageSize),
          slot % this.pageSize,
        )
    })
    this.device.queue.writeBuffer(this.resident, this.highOffset * 4, slots)
    this.group = null
    page.destroy()
  }

  refresh() {
    this.lastFocus = undefined
    this.lastIndex = undefined
    this.stableFrames = 0
    this.controller?.abort()
  }

  // Minimal exposes the full surrounding ring in Select. Keep Preview
  // downloads limited to the focus and Depth's existing four neighbors.
  detailTargets() {
    const i = this.cells.focusedIndex
    const targets = [this.cells.focused.id]
    if (
      this.detailIds.length === 1 ||
      (this.minimal && this.cells.selectedIndex == null)
    )
      return targets
    const { cols } = this.config.lattice
    const left = i % cols > 0
    const right = i % cols < cols - 1
    if (left) targets.push(this.cells[i - 1]?.id)
    if (right) targets.push(this.cells[i + 1]?.id)
    for (const row of [i - cols, i + cols]) {
      targets.push(this.cells[row]?.id)
      if (this.minimal) {
        if (left) targets.push(this.cells[row - 1]?.id)
        if (right) targets.push(this.cells[row + 1]?.id)
      }
    }
    return targets
  }

  async loadDetail(id, layer, signal) {
    const { layerSrcFormat, layerIndexStart = 0 } = this.single
    const path = layerSrcFormat.replaceAll('{INDEX}', id + layerIndexStart)
    try {
      const response = await fetch(this.config.media.baseUrl + path, {
        signal,
      })
      if (!response.ok) return
      const bitmap = await createImageBitmap(await response.blob(), {
        resizeWidth: this.detail.width,
        resizeHeight: this.detail.height,
      })
      try {
        if (signal.aborted) return
        this.device.queue.copyExternalImageToTexture(
          { source: bitmap },
          { texture: this.detail, origin: [0, 0, layer] },
          [bitmap.width, bitmap.height],
        )
        this.detailIds[layer] = id
      } finally {
        bitmap.close()
      }
    } catch (error) {
      if (!signal.aborted) console.warn('Using atlas poster', error)
    }
  }

  update(encoder) {
    this.feedback =
      this.frame++ % 6 === 0 && this.staging.mapState === 'unmapped'
    if (this.feedback) encoder.clearBuffer(this.wanted)
    const id = this.cells.focused?.id
    const selected = this.minimal && this.cells.selectedIndex != null
    if (
      id !== this.lastFocus ||
      this.cells.focusedIndex !== this.lastIndex ||
      selected !== this.lastSelected
    ) {
      this.lastSelected = selected
      this.refresh()
      this.lastFocus = id
      this.lastIndex = this.cells.focusedIndex
    }
    if (!this.single || id == null) return
    // Minimal Select needs the whole ring as it expands. Depth can wait
    // out short pauses before fetching its neighbors.
    if (++this.stableFrames === 6) {
      this.controller = new AbortController()
      const targets = new Set(
        this.detailTargets().filter(
          (target) => target >= 0 && target < this.single.layers,
        ),
      )
      this.pending = []
      // Reserve distinct layers up front, keeping any cached target in place.
      let layer = 0
      for (const target of targets) {
        if (this.detailIds.includes(target)) continue
        while (targets.has(this.detailIds[layer])) layer++
        if (target === id || selected)
          void this.loadDetail(target, layer, this.controller.signal)
        else this.pending.push({ id: target, layer })
        layer++
      }
    } else if (this.stableFrames === 24) {
      for (const { id, layer } of this.pending)
        void this.loadDetail(id, layer, this.controller.signal)
    }
  }

  encode(encoder) {
    if (this.feedback)
      encoder.copyBufferToBuffer(
        this.wanted,
        0,
        this.staging,
        this.feedbackOffset,
        this.wanted.size,
      )
  }

  submit(onReady) {
    if (!this.feedback) return
    const frame = this.frame
    const buffer = this.staging
    buffer.mapAsync(GPUMapMode.READ).then(
      () => {
        if (this.disposed) return
        const data = buffer.getMappedRange()
        onReady?.(data)
        const bits = new Uint32Array(data, this.feedbackOffset)
        this.versions.forEach(({ layers }, version) => {
          let requested = []
          const start = this.layout[version * 4 + 3]
          for (let i = 0; i < layers; i++) {
            const bit = start + i
            if (bits[bit >>> 5] & (1 << (bit & 31))) requested.push(i)
          }
          if (version === 2) {
            this.trackHigh(requested)
            requested = this.startupLayers(requested, frame)
          }
          this.loader.requestMediaLayerLoad(version, requested)
        })
        buffer.unmap()
      },
      (error) => {
        if (!this.disposed) console.warn('Poster feedback unavailable', error)
      },
    )
  }

  dispose() {
    this.disposed = true
    this.controller?.abort()
    this.staging.destroy()
    this.loader.removeEventListener('mediaLayerLoaded', this.upload)
  }
}
