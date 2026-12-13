import bridgeCell from './bridge-cell.wgsl?raw'
import {
  createComputePipeline,
  createFloatBuffer,
  requestDevice,
} from './compute'
import shader from './lattice.wgsl?raw'

const bridgeLayout = { cell: bridgeCell, stride: 5 }

export class GpuLattice {
  static async create(selectFeatures, layout = bridgeLayout) {
    const device = await requestDevice(selectFeatures)
    try {
      const pipeline = await createComputePipeline(
        device,
        'Lattice forces',
        layout.cell + shader,
        layout.constants,
      )
      // biome-ignore lint/complexity/noThisInStatic: DirectLattice shares this factory.
      return new this(device, pipeline, layout.stride)
    } catch (error) {
      device.destroy()
      throw error
    }
  }

  constructor(device, pipeline, stride) {
    this.stride = stride
    this.device = device
    this.pipeline = pipeline
    this.frame = device.createBuffer({
      label: 'Lattice parameters',
      size: 36 * 4,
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
      buffer?.destroy()
    this.states = null
    this.readback = null
  }

  seed(cells) {
    const { stride } = this
    const state = new Float32Array(cells.length * stride)
    const origins = new Float32Array(cells.length * 2)
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i]
      state[i * stride] = cell.x
      state[i * stride + 1] = cell.y
      state[i * stride + 2] = cell.vx
      state[i * stride + 3] = cell.vy
      origins[i * 2] = cell.ix
      origins[i * 2 + 1] = cell.iy
    }
    const { device, pipeline } = this
    const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC
    this.origins = createFloatBuffer(
      device,
      'Lattice origins',
      GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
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

  encode(encoder, cells, frame) {
    if (this.failure) throw this.failure
    if (!this.states) this.seed(cells)
    const { device, pipeline } = this
    device.queue.writeBuffer(this.frame, 0, frame)
    const pass = encoder.beginComputePass()
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, this.groups[this.index])
    pass.dispatchWorkgroups(Math.ceil(cells.length / 128))
    pass.end()
    this.index = 1 - this.index
    return this.states[this.index]
  }

  async step(cells, frame, publish) {
    const { device, stride } = this
    const encoder = device.createCommandEncoder()
    const output = this.encode(encoder, cells, frame)
    this.readback ??= device.createBuffer({
      label: 'WebGL motion bridge',
      size: output.size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
    const { readback } = this
    encoder.copyBufferToBuffer(output, 0, readback, 0, readback.size)
    device.queue.submit([encoder.finish()])
    await readback.mapAsync(GPUMapMode.READ)
    try {
      if (this.failure) throw this.failure
      const data = new Float32Array(readback.getMappedRange())
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i]
        const offset = i * stride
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
