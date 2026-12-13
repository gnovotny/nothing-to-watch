// Run on the fixed simulation clock. Keep the light's path continuous
// between pauses, so stopping never replays the same sweep.
export class IdleLight {
  quiet = 0
  gain = 0
  time = 0
  x = 0
  y = 0
  intensity = 0

  step(focus, selected, pointer) {
    const resting =
      focus != null &&
      focus === this.focus &&
      !selected &&
      !pointer?.down &&
      (pointer?.speedScale ?? 0) <= 0.005 &&
      (pointer?.zoom ?? 1) === this.zoom
    this.focus = focus
    this.zoom = pointer?.zoom ?? 1
    this.quiet = resting ? Math.min(90, this.quiet + 1) : 0
    this.gain =
      this.quiet === 90
        ? Math.min(1, this.gain + 1 / 120)
        : Math.max(0, this.gain - 1 / 12)
    if (!this.gain) {
      this.intensity = 0
      return
    }
    this.time += 1 / 60
    const t = this.time
    const angle = -2.3 + 0.37 * t + 0.48 * Math.sin(0.53 * t)
    this.x = Math.cos(angle)
    this.y = Math.sin(angle)
    this.intensity =
      this.gain *
      this.gain *
      (3 - 2 * this.gain) *
      (0.84 + 0.16 * Math.sin(0.83 * t))
  }
}
