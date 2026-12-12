// Distances are relative to the lens scale. Keep origins fixed in CSS pixels
// so a fast gesture leaves waves behind instead of dragging them along.
export class Ripples {
  waves = []
  speed = 0
  travel = 0

  update(x, y, scale, time, enabled) {
    const dt = time - this.time
    if (!enabled || !(dt > 0 && dt < 0.25) || scale !== this.scale) {
      this.waves.length = 0
      this.speed = this.travel = 0
      this.last = Number.NEGATIVE_INFINITY
      this.moving = false
    } else {
      const distance = Math.hypot(x - this.x, y - this.y) / scale
      this.speed +=
        (Math.min(distance / dt, 3) - this.speed) * (1 - Math.exp(-dt * 14))
      if (this.speed > 0.12) this.travel += distance
      while (this.waves.length && time - this.waves[0].start >= 1.2)
        this.waves.shift()

      if (this.travel > 0.04) this.moving = true
      const stopped = this.speed < 0.08 && this.moving
      if (
        stopped ||
        (this.speed > 0.12 && this.travel > 0.12 && time - this.last > 0.25)
      ) {
        this.waves.push({
          x,
          y,
          start: time,
          amplitude: stopped ? 0.62 : Math.min(1, 0.25 + this.speed * 0.38),
        })
        if (this.waves.length > 6) this.waves.shift()
        this.moving = !stopped
        this.last = time
        this.travel = 0
      }
    }
    this.time = enabled ? time : undefined
    this.scale = scale
    this.x = x
    this.y = y
  }
}
