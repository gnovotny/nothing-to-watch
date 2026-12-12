// Fixed 60 Hz, like the lattice. The two components encode stretch along
// the horizontal and diagonal axes. A quarter turn reverses their sign.
export class LensSpring {
  x = 0
  y = 0
  vx = 0
  vy = 0

  step(dx, dy, scale) {
    // A bounded response keeps pointer jumps tame and breathing nearly still.
    const gain = 0.11 / (dx * dx + dy * dy + (0.02 * scale) ** 2)
    const horizontal = gain * (dx * dx - dy * dy)
    const diagonal = gain * 2 * dx * dy
    this.vx = 0.72 * this.vx + 0.1 * (horizontal - this.x)
    this.vy = 0.72 * this.vy + 0.1 * (diagonal - this.y)
    this.x += this.vx
    this.y += this.vy
  }
}
