// Fixed 60 Hz, like the lattice. The two components encode stretch along
// the horizontal and diagonal axes. A quarter turn reverses their sign.
export class LensSpring {
  x = 0
  y = 0
  vx = 0
  vy = 0

  leadX = 0
  leadY = 0
  previousLeadX = 0
  previousLeadY = 0

  // Raw motion arrives before the simulated lens moves. Use displacement,
  // not pointer position, so hovering off-center cannot hold the lens open.
  approach(pointer, scale) {
    const x = pointer?.x
    const y = pointer?.y
    const dx = x != null && this.pointerX != null ? x - this.pointerX : 0
    const dy = y != null && this.pointerY != null ? y - this.pointerY : 0
    this.pointerX = x
    this.pointerY = y
    const length = Math.hypot(dx, dy, 0.008 * scale)
    this.previousLeadX = this.leadX
    this.previousLeadY = this.leadY
    this.leadX += 0.32 * (dx / length - this.leadX)
    this.leadY += 0.32 * (dy / length - this.leadY)
  }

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
