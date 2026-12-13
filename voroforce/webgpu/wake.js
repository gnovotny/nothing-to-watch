import sampling from './wake-sampling.wgsl?raw'

// Mesh and Chaos share shader code but have no wave texture.
export function wakeSampling(enabled) {
  return enabled
    ? sampling
    : 'fn sampleWake(screen: vec2f) -> vec3f { return vec3f(0); }'
}

const HZ = 120
const MAX_STEPS = 6
const ECHO_TICKS = 36
const PULSE_TICKS = 12
const STRIDE = 256

export class Wake {
  pulseTicks = 0

  constructor(device, pipeline, width, height, view) {
    this.device = device
    this.pipeline = pipeline
    const scale =
      Math.max(Math.min(width, height), Math.max(width, height) / 2) / 2
    this.size = [width, height].map((n) =>
      Math.max(8, Math.ceil((n * 96) / scale)),
    )
    this.slopes = device.createTexture({
      size: this.size,
      format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    })
    this.view = this.slopes.createView()
    this.states = [0, 1].map(() =>
      device.createBuffer({
        size: this.size[0] * this.size[1] * 8,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      }),
    )
    // Delay the original path in simulation ticks so turns survive a reversal.
    this.echo = new Float32Array(ECHO_TICKS * 5)
    this.cursor = 0
    this.params = new Float32Array((MAX_STEPS * STRIDE) / 4)
    this.buffer = device.createBuffer({
      size: this.params.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    this.groups = this.states.map((state, index) =>
      Array.from({ length: MAX_STEPS }, (_, step) =>
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: view } },
            {
              binding: 4,
              resource: {
                buffer: this.buffer,
                offset: step * STRIDE,
                size: 48,
              },
            },
            { binding: 1, resource: { buffer: state } },
            { binding: 2, resource: { buffer: this.states[1 - index] } },
            { binding: 3, resource: this.view },
          ],
        }),
      ),
    )
    this.index = 0
  }

  encode(encoder, cx, cy, width, height, time, enabled, selected = false) {
    const x = (cx * this.size[0]) / width
    const y = (cy * this.size[1]) / height
    // Track the mode even while Select has faded the simulation to zero.
    // Initializing or resizing an already selected view is not a gesture.
    const changed = this.selected != null && this.selected !== selected
    this.selected = selected
    if (changed) {
      this.pulseTicks = PULSE_TICKS
      this.echo.fill(0)
    }
    // Deselect can precede the first visible frame. Keep the pulse queued.
    if (!enabled && this.time == null) return
    const reset = this.time == null || time - this.time > 0.2 || !enabled
    if (reset) {
      if (this.time != null && !changed) this.pulseTicks = 0
      for (const state of this.states) encoder.clearBuffer(state)
      this.x = x
      this.y = y
      this.vx = this.vy = 0
      this.echo.fill(0)
    }
    const ticks = reset ? 1 : Math.floor((time - this.time) * HZ)
    if (ticks < 1) return
    const steps = Math.min(ticks, MAX_STEPS)
    const dx = (x - this.x) / steps
    const dy = (y - this.y) / steps
    for (let i = 0; i < steps; i++) {
      this.vx += (dx - this.vx) * 0.24
      this.vy += (dy - this.vy) * 0.24
      const speed = Math.hypot(this.vx, this.vy)
      const a = (i * STRIDE) / 4
      this.params[a] = this.x + dx * (i + 1)
      this.params[a + 1] = this.y + dy * (i + 1)
      this.params[a + 2] = this.vx / Math.max(speed, 0.01)
      this.params[a + 3] = this.vy / Math.max(speed, 0.01)
      // Limit the pile-up when the pointer travels with the crest (0.54 cells/tick).
      const resonance = Math.max(0, 1 - Math.abs(speed - 0.54) / 0.45)
      this.params[a + 4] =
        Math.min(1.8, Math.max(0, speed - 0.05)) * (0.65 - 0.24 * resonance)
      this.params[a + 5] = speed

      // Replay only the leading crest. Slow movement and breathing stay quiet.
      const gain = 0.3 * Math.min(1, Math.max(0, (speed - 0.75) / 0.85))
      for (let k = 0; k < 5; k++) {
        this.params[a + 6 + k] = this.echo[this.cursor + k]
        this.echo[this.cursor + k] = this.params[a + k]
      }
      this.echo[this.cursor + 4] *= gain
      this.cursor = (this.cursor + 5) % this.echo.length

      // Ease the impulse in and out over 100 ms, independent of frame rate.
      let pulse = 0
      if (this.pulseTicks > 0 && enabled) {
        const t = (this.pulseTicks - 0.5) / PULSE_TICKS
        pulse = Math.sin(Math.PI * t) * (selected ? 0.95 : -0.45)
        this.pulseTicks--
      }
      this.params[a + 11] = pulse
    }
    this.x = x
    this.y = y
    this.time = enabled ? (reset ? time : this.time + ticks / HZ) : undefined
    this.device.queue.writeBuffer(
      this.buffer,
      0,
      this.params,
      0,
      (steps * STRIDE) / 4,
    )
    const pass = encoder.beginComputePass()
    pass.setPipeline(this.pipeline)
    for (let i = 0; i < steps; i++) {
      pass.setBindGroup(0, this.groups[this.index][i])
      pass.dispatchWorkgroups(
        Math.ceil(this.size[0] / 8),
        Math.ceil(this.size[1] / 8),
      )
      this.index = 1 - this.index
    }
    pass.end()
  }

  destroy() {
    this.buffer.destroy()
    this.slopes.destroy()
    for (const state of this.states) state.destroy()
  }
}
