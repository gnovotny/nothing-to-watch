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

  sample(elapsed, gpuMs) {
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
      fast = gpuMs * ratio < budget * 0.6 && elapsed < budget * 0.75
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

// One pair per feedback frame. The staging buffer cannot be reused until
// its previous map completes, so a single query set suffices.
export class MotionTimer {
  constructor(device) {
    const querySet = device.createQuerySet({ type: 'timestamp', count: 2 })
    this.start = { querySet, beginningOfPassWriteIndex: 0 }
    this.end = { querySet, endOfPassWriteIndex: 1 }
    this.buffer = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
    })
  }

  resolve(encoder, staging) {
    encoder.resolveQuerySet(this.start.querySet, 0, 2, this.buffer, 0)
    encoder.copyBufferToBuffer(this.buffer, 0, staging, 0, 16)
  }

  milliseconds(data) {
    const times = new BigUint64Array(data, 0, 2)
    return Number(times[1] - times[0]) / 1e6
  }
}
