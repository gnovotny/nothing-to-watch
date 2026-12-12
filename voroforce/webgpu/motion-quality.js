const budget = 1000 / 60

export class MotionQuality {
  level = 1
  slow = 0
  fast = 0

  constructor(frames) {
    this.frames = frames
  }

  get frame() {
    return this.frames[this.level]
  }

  sample(elapsed, gpuMs, upscaleMs = 0) {
    // Without usable timestamps, retain the original completion-time policy.
    const upgrade = this.level === 1 ? 0.45 : 0.6
    let slow = elapsed > budget * 0.9
    let fast = elapsed < budget * upgrade
    if (gpuMs > 0 && Number.isFinite(gpuMs)) {
      // Reserve time for simulation and compositing. Long queue delays
      // still matter, even when the draw itself is cheap.
      slow = gpuMs > budget * 0.75 || elapsed > budget
      const current = this.frame
      const next = this.frames[this.level - 1] ?? current
      // A conservative estimate: some costs stay fixed as pixels increase.
      const ratio =
        (next.width * next.height) / (current.width * current.height)
      // Upscaling covers the same canvas at either reduced level and
      // disappears entirely at native resolution.
      const fixed = upscaleMs > 0 && upscaleMs < gpuMs ? upscaleMs : 0
      const projected = (gpuMs - fixed) * ratio + (this.level > 1 ? fixed : 0)
      fast = projected < budget * 0.6 && elapsed < budget * 0.75
    }
    this.slow = slow ? this.slow + 1 : Math.max(0, this.slow - 1)
    this.fast = fast ? this.fast + 1 : Math.max(0, this.fast - 2)
    if (this.slow >= 3 && this.level < this.frames.length - 1) {
      this.level++
    } else if (this.fast >= 8 && this.level > 0) {
      this.level--
    } else return
    this.slow = this.fast = 0
  }
}

// The poster readback provides the timestamps on feedback frames only.
// Reduced frames also record when the final upscale starts.
export class MotionTimer {
  static bytes = 3 * BigUint64Array.BYTES_PER_ELEMENT

  constructor(device) {
    const querySet = device.createQuerySet({ type: 'timestamp', count: 3 })
    this.start = { querySet, beginningOfPassWriteIndex: 0 }
    this.end = { querySet, endOfPassWriteIndex: 1 }
    this.present = {
      querySet,
      beginningOfPassWriteIndex: 1,
      endOfPassWriteIndex: 2,
    }
    this.buffer = device.createBuffer({
      size: MotionTimer.bytes,
      usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
    })
  }

  resolve(encoder, staging, upscaled) {
    const count = upscaled ? 3 : 2
    encoder.resolveQuerySet(this.start.querySet, 0, count, this.buffer, 0)
    encoder.copyBufferToBuffer(this.buffer, 0, staging, 0, count * 8)
  }

  read(data, upscaled) {
    const times = new BigUint64Array(data, 0, upscaled ? 3 : 2)
    const end = times[upscaled ? 2 : 1]
    return {
      gpuMs: Number(end - times[0]) / 1e6,
      upscaleMs: Number(end - times[1]) / 1e6,
    }
  }
}
