// Samples include GPU queueing and the time until the browser delivers the
// result. Leave some of the 60 Hz budget for compositing and other work.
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

  sample(ms) {
    // Lower detail after repeated pressure. Require a longer stretch of
    // headroom to increase it, especially for the jump back to native.
    const upgrade = this.level === 1 ? 0.45 : 0.6
    this.slow = ms > budget * 0.9 ? this.slow + 1 : Math.max(0, this.slow - 1)
    this.fast =
      ms < budget * upgrade ? this.fast + 1 : Math.max(0, this.fast - 2)
    if (this.slow >= 3 && this.level < this.frames.length - 1) {
      this.level++
    } else if (this.fast >= 8 && this.level > 0) {
      this.level--
    } else return
    this.slow = this.fast = 0
  }
}
