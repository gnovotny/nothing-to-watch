const PAGE_COUNT = 8

export class Posters {
  constructor(device, store) {
    this.device = device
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
    this.textures = this.versions.slice(0, 2).map((v) => this.atlas(v))
    // Pack high-resolution layers in arrival order. Eight bindings cover
    // the entire library without reallocating or copying previous uploads.
    this.high = this.versions[2]
    this.pageSize = Math.ceil(this.high.layers / PAGE_COUNT)
    this.pages = []
    this.slots = new Map()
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
    this.staging = device.createBuffer({
      size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
    this.frame = 0
    this.detailId = -1
    this.single = this.config.media.versions[3]
    this.detail = device.createTexture({
      size: [this.single?.tileWidth ?? 1, this.single?.tileHeight ?? 1],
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

  atlas({ width, height, layers }, count = layers) {
    return this.device.createTexture({
      size: [width, height, count],
      format: this.device.features.has('texture-compression-etc2')
        ? 'etc2-rgb8unorm'
        : 'bc1-rgba-unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    })
  }

  highGroup(pipeline) {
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
    let slot = layerIndex
    let slice = layerIndex
    if (versionIndex === 2) {
      slot = this.slots.get(layerIndex) ?? this.slots.size
      this.slots.set(layerIndex, slot)
      const page = Math.floor(slot / this.pageSize)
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
      new Uint32Array([slot + 1]),
    )
  }

  refresh() {
    this.lastFocus = undefined
    this.stableFrames = 0
    this.controller?.abort()
  }

  // Keep just the focused JPEG. A rapid pointer sweep should not start a
  // download for every poster crossed or replace a newer image on completion.
  async loadDetail(id) {
    const controller = new AbortController()
    this.controller = controller
    const { layerSrcFormat, layerIndexStart = 0 } = this.single
    const path = layerSrcFormat.replaceAll('{INDEX}', id + layerIndexStart)
    try {
      const response = await fetch(this.config.media.baseUrl + path, {
        signal: controller.signal,
      })
      if (!response.ok) return
      const bitmap = await createImageBitmap(await response.blob(), {
        resizeWidth: this.detail.width,
        resizeHeight: this.detail.height,
      })
      try {
        if (controller.signal.aborted) return
        this.device.queue.copyExternalImageToTexture(
          { source: bitmap },
          { texture: this.detail },
          [bitmap.width, bitmap.height],
        )
        this.detailId = id
      } finally {
        bitmap.close()
      }
    } catch (error) {
      if (!controller.signal.aborted) console.warn('Using atlas poster', error)
    }
  }

  update(encoder) {
    this.feedback =
      this.frame++ % 6 === 0 && this.staging.mapState === 'unmapped'
    if (this.feedback) encoder.clearBuffer(this.wanted)
    const id = this.cells.focused?.id
    if (id !== this.lastFocus) {
      this.refresh()
      this.lastFocus = id
    }
    if (
      this.single &&
      id != null &&
      id < this.single.layers &&
      id !== this.detailId &&
      ++this.stableFrames === 6
    )
      void this.loadDetail(id)
  }

  encode(encoder) {
    if (this.feedback)
      encoder.copyBufferToBuffer(
        this.wanted,
        0,
        this.staging,
        0,
        this.wanted.size,
      )
  }

  submit() {
    if (!this.feedback) return
    const buffer = this.staging
    buffer.mapAsync(GPUMapMode.READ).then(
      () => {
        if (this.disposed) return
        const bits = new Uint32Array(buffer.getMappedRange())
        this.versions.forEach(({ layers }, version) => {
          const requested = []
          const start = this.layout[version * 4 + 3]
          for (let i = 0; i < layers; i++) {
            const bit = start + i
            if (bits[bit >>> 5] & (1 << (bit & 31))) requested.push(i)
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
