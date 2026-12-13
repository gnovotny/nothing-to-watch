import { CustomEventTarget } from '../../../utils/custom-event-target'
import { TickEvent } from './utils'

export class ManualTicker extends CustomEventTarget {
  fpsLimit = 0
  nextRequests = 0
  totalPausedTime = 0
  pauseStart = 0
  running = false
  constructor(fpsGraph) {
    super()
    this.fpsGraph = fpsGraph
    this.lastFrameTime = performance.now()
    this.current = this.lastFrameTime
    this.pauseStart = this.lastFrameTime
    this.elapsed = 0
    this.delta = 16
    this.tick = this.tick.bind(this)
  }

  start() {
    if (this.killed) return
    if (this.running) return
    this.running = true
    this.frameTime = undefined
    this.deadline = undefined

    if (this.pauseStart) {
      this.totalPausedTime += performance.now() - this.pauseStart
    }

    requestAnimationFrame(this.tick)
  }

  stop() {
    this.running = false
    this.pauseStart = performance.now()
    this.nextRequests = 0
  }

  kill() {
    this.stop()
    this.killed = true
  }

  tick(frameTime) {
    if (!this.running) return
    if (this.fpsLimit > 0) {
      // Both producers have finished. Wait for the next display interval
      // without requesting another simulation or losing the elapsed time.
      const interval = 1000 / this.fpsLimit
      const due =
        this.deadline ?? (this.frameTime ?? frameTime - interval) + interval
      // Chrome rounds frame timestamps to fractions of a millisecond.
      if (frameTime + 0.25 < due) {
        requestAnimationFrame(this.tick)
        return
      }
      // Keep fractional refresh intervals, but never catch up after a stall.
      this.deadline = (frameTime - due >= interval ? frameTime : due) + interval
    } else {
      this.deadline = undefined
    }
    this.nextRequests = 0
    this.fpsGraph?.end()
    this.fpsGraph?.begin()

    // update metrics
    const currentTime = performance.now()
    // Use the display timestamp so a delayed callback does not change the
    // simulation rate. Do not count time spent paused.
    this.delta = this.frameTime == null ? 1000 / 60 : frameTime - this.frameTime
    this.frameTime = frameTime
    this.current = currentTime
    this.elapsed = this.current - this.lastFrameTime - this.totalPausedTime

    // trigger event
    this.dispatchEvent(
      new TickEvent({
        delta: this.delta,
        current: this.current,
        elapsed: this.elapsed,
      }),
    )
  }

  next() {
    if (!this.running) return
    this.nextRequests++
    if (this.nextRequests !== 2) return
    requestAnimationFrame(this.tick)
  }

  freeze() {
    this.stop()
  }

  unfreeze() {
    this.start()
  }
}
