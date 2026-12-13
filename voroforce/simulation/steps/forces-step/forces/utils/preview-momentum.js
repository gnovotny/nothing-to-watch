import { smoothstep } from '../../../../../utils'

// The lattice runs at 60 Hz. Keep the direction of the last sustained
// sweep, even if the pointer has already stopped or turned a corner.
export class PreviewMomentum {
  vx = 0
  vy = 0
  x = 0
  y = 0

  step(dx, dy, maxSpeed) {
    if (!(maxSpeed > 0) || Math.hypot(dx, dy) > 1.1 * maxSpeed) {
      this.vx = this.vy = this.x = this.y = 0
      return
    }
    const speed = Math.hypot(this.vx, this.vy)
    // Only react to lost forward speed. Accelerating along the same
    // path shouldn't produce a second push.
    const forward = (dx * this.vx + dy * this.vy) / Math.max(0.001, speed)
    const brake = smoothstep(0.08, 0.55, (speed - forward) / maxSpeed)
    const gain =
      (0.14 * smoothstep(0.12, 0.5, speed / maxSpeed) * brake) / maxSpeed
    this.x += 0.25 * (gain * this.vx - this.x)
    this.y += 0.25 * (gain * this.vy - this.y)
    this.vx += 0.15 * (dx - this.vx)
    this.vy += 0.15 * (dy - this.vy)
    if (Math.abs(this.x) + Math.abs(this.y) < 0.0001) this.x = this.y = 0
  }
}
