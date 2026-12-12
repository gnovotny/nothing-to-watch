// Minimal uses the same DXT1 atlases and CPU loader as the WebGL display.
export class Posters {
  constructor(device, store) {
    this.device = device
    this.loader = store.get('loader')
    this.cells = store.get('cells')
    this.config = store.get('config')
    this.versions = this.config.media.versions.slice(0, 3)
    this.layout = []
    let offset = 0
    this.textures = this.versions.map(
      ({ width, height, cols, rows, layers }) => {
        this.layout.push(cols, rows, layers, offset)
        offset += layers
        return device.createTexture({
          size: [width, height, layers],
          format: 'bc1-rgba-unorm',
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        })
      },
    )
    this.resident = device.createBuffer({
      size: offset * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    })
    this.loader.addEventListener('mediaLayerLoaded', this.upload)
    if (this.config.media.preload === 'v0')
      this.loader.preloadAllMediaLayersVersion0()
    else this.loader.preloadFirstMediaLayerAllGridVersions()
  }

  upload = ({ data: { versionIndex, layerIndex, bytes } }) => {
    const texture = this.textures[versionIndex]
    if (!texture) return
    const { width, height } = texture
    this.device.queue.writeTexture(
      { texture, origin: [0, 0, layerIndex] },
      bytes,
      { bytesPerRow: width * 2 },
      [width, height, 1],
    )
    const offset = this.layout[versionIndex * 4 + 3] + layerIndex
    this.device.queue.writeBuffer(
      this.resident,
      offset * 4,
      new Uint32Array([1]),
    )
  }

  request(version, id) {
    const { cols, rows, layers } = this.versions[version]
    this.loader.requestMediaLayerLoad(version, [
      Math.floor(id / (cols * rows)) % layers,
    ])
  }

  refresh() {
    this.lastFocus = undefined
    const wanted = this.versions.map(() => new Set())
    for (const cell of this.cells) {
      if (!cell.targetMediaVersion) continue
      const v = Math.min(cell.targetMediaVersion, 2)
      const { cols, rows, layers } = this.versions[v]
      wanted[v].add(Math.floor(cell.id / (cols * rows)) % layers)
    }
    wanted.forEach((layers, version) =>
      this.loader.requestMediaLayerLoad(version, layers),
    )
  }

  update() {
    const focus = this.cells.focused
    if (!focus || focus === this.lastFocus) return
    this.lastFocus = focus
    const { cols } = this.config.lattice
    // IDs are assigned in poster subgrids. Prefetch the surrounding subgrids.
    for (let y = -12; y <= 12; y += 6) {
      for (let x = -18; x <= 18; x += 9) {
        const cell = this.cells[focus.index + y * cols + x]
        if (cell && cell.row === focus.row + y)
          this.request(Math.abs(x) <= 9 && Math.abs(y) <= 6 ? 2 : 1, cell.id)
      }
    }
  }

  dispose() {
    this.loader.removeEventListener('mediaLayerLoaded', this.upload)
  }
}
