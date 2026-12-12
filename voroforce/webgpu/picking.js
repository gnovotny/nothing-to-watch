const BYTES = 16 + 5 * 16 + 16

export class Picker {
  slots = []
  requests = []
  generation = 0

  constructor(device, pipeline, cells) {
    this.device = device
    this.pipeline = pipeline
    this.cells = cells
  }

  request({ x, y }) {
    // Several controls can query the same pointer during one frame.
    const existing = this.requests.find((r) => r.x === x && r.y === y)
    if (existing) return existing.result
    const request = { x, y }
    request.result = new Promise((resolve) => {
      request.resolve = resolve
    })
    this.requests.push(request)
    return request.result
  }

  reset() {
    this.generation++
    for (const request of this.requests) request.resolve(null)
    this.requests = []
  }

  createSlot() {
    const buffer = (size, usage) => this.device.createBuffer({ size, usage })
    const slot = {
      pixel: buffer(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST),
      output: buffer(BYTES, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC),
      staging: buffer(BYTES, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ),
    }
    this.slots.push(slot)
    return slot
  }

  encode(encoder, image, states, dimensions, cache, pinned) {
    const { device, pipeline } = this
    for (const request of this.requests) {
      const slot = this.slots.find((s) => !s.request) ?? this.createSlot()
      slot.request = request
      request.pinned = pinned
      const coord = (v, extent, size) =>
        Math.max(0, Math.min(size - 1, Math.floor((v * size) / extent)))
      device.queue.writeBuffer(
        slot.pixel,
        0,
        new Uint32Array([
          coord(request.x, dimensions.width, image.width),
          coord(request.y, dimensions.height, image.height),
          pinned ?? -1,
          0,
        ]),
      )
      const pass = encoder.beginComputePass()
      pass.setPipeline(pipeline)
      pass.setBindGroup(
        0,
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: image.createView() },
            { binding: 1, resource: { buffer: states } },
            { binding: 2, resource: { buffer: slot.pixel } },
            { binding: 3, resource: { buffer: slot.output } },
            { binding: 4, resource: { buffer: cache } },
          ],
        }),
      )
      pass.dispatchWorkgroups(1)
      pass.end()
      encoder.copyBufferToBuffer(slot.output, 0, slot.staging, 0, BYTES)
    }
    this.requests = []
  }

  submit() {
    for (const slot of this.slots) {
      if (slot.request && !slot.mapping) void this.read(slot)
    }
  }

  async read(slot) {
    const generation = this.generation
    const { staging, request } = slot
    slot.mapping = true
    try {
      await staging.mapAsync(GPUMapMode.READ)
      if (generation !== this.generation) return request.resolve(null)
      const data = staging.getMappedRange()
      const indices = Array.from(new Int32Array(data, 0, 4))
      const values = new Float32Array(data, 16)
      const tracked = [...indices, request.pinned]
      tracked.forEach((index, k) => {
        const cell = this.cells[index]
        if (!cell) return
        if (k < 4 && index !== this.cells.focusedIndex) {
          cell.localWeight = cell.weight = values[20 + k]
        }
        cell.localX = cell.x = values[k * 4]
        cell.localY = cell.y = values[k * 4 + 1]
        cell.vx = values[k * 4 + 2]
        cell.vy = values[k * 4 + 3]
      })
      request.resolve(indices)
    } catch {
      request.resolve(null)
    } finally {
      staging.unmap()
      slot.mapping = false
      slot.request = null
    }
  }
}
