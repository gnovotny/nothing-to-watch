import {
  createComputePipeline,
  createFloatBuffer,
  requestDevice,
} from './compute'
import shader from './lattice.wgsl?raw'

const STRIDE = 5

export class GpuLattice {
  static async create() {
    const device = await requestDevice()
    try {
      const pipeline = await createComputePipeline(
        device,
        'Lattice forces',
        shader,
      )
      return new GpuLattice(device, pipeline)
    } catch (error) {
      device.destroy()
      throw error
    }
  }

  constructor(device, pipeline) {
    this.device = device
    this.pipeline = pipeline
    this.frame = device.createBuffer({
      label: 'Lattice parameters',
      size: 28 * 4,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    device.lost.then(({ message }) => {
      this.failure = new Error(message || 'WebGPU device lost')
    })
    device.addEventListener('uncapturederror', ({ error }) => {
      this.failure = error
    })
  }

  reset() {
    if (!this.states) return
    for (const buffer of [...this.states, this.origins, this.readback])
      buffer.destroy()
    this.states = null
  }

  seed(cells) {
    const state = new Float32Array(cells.length * STRIDE)
    const origins = new Float32Array(cells.length * 2)
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i]
      state[i * STRIDE] = cell.localX
      state[i * STRIDE + 1] = cell.localY
      state[i * STRIDE + 2] = cell.vx
      state[i * STRIDE + 3] = cell.vy
      origins[i * 2] = cell.localIx
      origins[i * 2 + 1] = cell.localIy
    }
    const { device, pipeline } = this
    const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
    this.origins = createFloatBuffer(
      device,
      'Lattice origins',
      GPUBufferUsage.STORAGE,
      origins,
    )
    this.states = [
      createFloatBuffer(device, 'Lattice A', usage, state),
      device.createBuffer({
        label: 'Lattice B',
        usage,
        size: state.byteLength,
      }),
    ]
    this.readback = device.createBuffer({
      label: 'WebGL motion bridge',
      size: state.byteLength,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
    this.index = 0
    this.groups = this.states.map((input, i) =>
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [this.frame, this.origins, input, this.states[1 - i]].map(
          (buffer, binding) => ({ binding, resource: { buffer } }),
        ),
      }),
    )
  }

  async step(cells, frame, publish) {
    if (this.failure) throw this.failure
    if (!this.states) this.seed(cells)
    const { device, pipeline, readback } = this
    device.queue.writeBuffer(this.frame, 0, frame)
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginComputePass()
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, this.groups[this.index])
    pass.dispatchWorkgroups(Math.ceil(cells.length / 128))
    pass.end()
    this.index = 1 - this.index
    encoder.copyBufferToBuffer(
      this.states[this.index],
      0,
      readback,
      0,
      readback.size,
    )
    device.queue.submit([encoder.finish()])
    await readback.mapAsync(GPUMapMode.READ)
    try {
      if (this.failure) throw this.failure
      const data = new Float32Array(readback.getMappedRange())
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i]
        const offset = i * STRIDE
        cell.localX = cell.x = data[offset]
        cell.localY = cell.y = data[offset + 1]
        cell.initialVx = cell.vx = data[offset + 2]
        cell.initialVy = cell.vy = data[offset + 3]
        publish(cell, data[offset + 4] !== 0)
      }
    } finally {
      readback.unmap()
    }
  }

  dispose() {
    this.device.destroy()
  }
}
