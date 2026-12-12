// The force coefficients and pointer speed limits are tuned for 60 Hz.
// Advance to the end of the interval containing the display time. The
// renderer can then interpolate back from that state without adding a tick
// of latency at 60 Hz.
export class MotionClock {
  ahead = 0
  steps = 1

  advance(delta) {
    // Manual advances, startup and resuming a suspended tab get one tick.
    if (!(delta > 0) || delta >= 250) {
      this.ahead = 0
      this.steps = 1
      return this.steps
    }

    // Drop time beyond two ticks instead of accumulating a catch-up backlog.
    const ticks = Math.min(2, delta * 0.06) - this.ahead
    const nearest = Math.round(ticks)
    // Animation timestamps can be rounded to a tenth of a millisecond.
    const due = Math.abs(ticks - nearest) < 0.007 ? nearest : ticks
    this.steps = Math.max(0, Math.ceil(due))
    this.ahead = this.steps - due
    return this.steps
  }
}
