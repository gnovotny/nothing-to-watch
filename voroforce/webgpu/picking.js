const MOTION_COUNT = 7
const BYTES = 16 + MOTION_COUNT * 16 + 16

export class Picker {
  slots = []
  encoded = []
  requests = []
  generation = 0

  constructor(device, pipeline, cells) {
    this.device = device
    this.pipeline = pipeline
    this.cells = cells
  }

  request({ x, y, focusMargin = 0 }) {
    // Only coalesce adjacent reads. A click sequence A, B, A must stay ordered.
    const last = this.requests.at(-1)
    if (
      last &&
      last.x === x &&
      last.y === y &&
      last.focusMargin === focusMargin
    )
      return last.result
    const request = { x, y, focusMargin }
    request.result = new Promise((resolve) => {
      request.resolve = resolve
    })
    this.requests.push(request)
    return request.result
  }

  reset() {
    this.generation++
    this.lastRead = undefined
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

  encode(
    encoder,
    [image, highBits],
    states,
    dimensions,
    canvas,
    cache,
    pinned,
    pickBindings,
    cols,
  ) {
    const { device, pipeline } = this
    for (const request of this.requests) {
      const slot = this.slots.find((s) => !s.request) ?? this.createSlot()
      this.encoded.push(slot)
      slot.request = request
      request.pinned = pinned
      request.cols = cols
      const coord = (v, extent, native) =>
        Math.max(0, Math.min(native - 1, Math.floor((v * native) / extent)))
      device.queue.writeBuffer(
        slot.pixel,
        0,
        new Uint32Array([
          coord(request.x, dimensions.width, canvas.width),
          coord(request.y, dimensions.height, canvas.height),
          pinned ?? -1,
          Math.round((request.focusMargin * canvas.width) / dimensions.width),
        ]),
      )
      const pass = encoder.beginComputePass()
      pass.setPipeline(pipeline)
      pass.setBindGroup(
        0,
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            ...pickBindings,
            { binding: 3, resource: image.createView() },
            ...(highBits
              ? [{ binding: 9, resource: highBits.createView() }]
              : []),
            { binding: 4, resource: { buffer: states } },
            { binding: 5, resource: { buffer: slot.pixel } },
            { binding: 6, resource: { buffer: slot.output } },
            { binding: 7, resource: { buffer: cache } },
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
    // Map in parallel, then apply motion and resolve clicks in submission order.
    for (const slot of this.encoded)
      this.lastRead = this.read(slot, this.lastRead)
    this.encoded.length = 0
  }

  async read(slot, previous) {
    const generation = this.generation
    const { staging, request } = slot
    try {
      const [, mapped] = await Promise.allSettled([
        previous,
        staging.mapAsync(GPUMapMode.READ),
      ])
      if (generation !== this.generation || mapped.status === 'rejected')
        return request.resolve(null)
      const data = staging.getMappedRange()
      const indices = Array.from(new Int32Array(data, 0, 4))
      // Uncovered pixels have no cell to select.
      if (indices[0] < 0) return request.resolve(null)
      const values = new Float32Array(data, 16)
      // Use the grid from the submitted frame, even if it has since resized.
      const tracked = [
        ...indices,
        request.pinned,
        indices[0] - request.cols,
        indices[0] + request.cols,
      ]
      tracked.forEach((index, k) => {
        const cell = this.cells[index]
        if (!cell) return
        if (k < 4 && index !== this.cells.focusedIndex) {
          cell.localWeight = cell.weight = values[MOTION_COUNT * 4 + k]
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
      slot.request = null
    }
  }
}
