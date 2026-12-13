const smooth = (t) => t * t * (3 - 2 * t)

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

  speedX = 0
  speedY = 0
  travel = 0
  handoff = 0
  previousHandoff = 0

  // Both sites come from the same displayed pixel. Their shared
  // bisector is independent of which one currently wins the pick.
  transfer(x, y, first, second, aspect) {
    let share = 0
    if (this.travel && first && second) {
      const dx = (first.x - second.x) * aspect
      const dy = first.y - second.y
      const gap = dx * dx + dy * dy
      if (gap > 1) {
        const mx = (first.x + second.x - 2 * x) * aspect
        const my = first.y + second.y - 2 * y
        // Measure across and along the border in half-gap units. Keep
        // the inner half of each poster still, but let off-center
        // crossings near a corner share some of the magnification.
        const across = (mx * dx + my * dy) / gap
        const along = (mx * dy - my * dx) / gap
        const border = smooth(Math.max(0, 1 - 4 * across * across))
        const taper = smooth(Math.max(0, 1 - along * along))
        // Glide along a seam without pulsing. Use the filtered pointer
        // velocity in the same poster proportions as the site positions.
        const vx = this.speedX * aspect
        const vy = this.speedY
        const normal = vx * dx + vy * dy
        const alignment = (normal * normal) / (gap * (vx * vx + vy * vy))
        const crossing = smooth(Math.min(1, 2 * alignment))
        share = this.travel * border * taper * crossing
      }
    }
    this.previousHandoff = this.handoff
    this.handoff += 0.24 * (share - this.handoff)
  }

  // Raw motion arrives before the simulated lens moves. Use displacement,
  // not pointer position, so hovering off-center cannot hold the lens open.
  approach(pointer, scale, focusWeight = 0) {
    const x = pointer?.x
    const y = pointer?.y
    const dx = x != null && this.pointerX != null ? x - this.pointerX : 0
    const dy = y != null && this.pointerY != null ? y - this.pointerY : 0
    this.pointerX = x
    this.pointerY = y
    // Mouse events can arrive several ticks apart. Smooth signed velocity
    // before normalizing so one event cannot open and close the whole lens.
    const tracking = pointer && dx * dx + dy * dy <= (0.35 * scale) ** 2
    if (!tracking) {
      this.speedX = this.speedY = 0
    } else {
      // Follow sustained movement more closely through reversals.
      const response =
        0.32 +
        0.28 * Math.min(1, (this.speedX ** 2 + this.speedY ** 2) / 0.012 ** 2)
      this.speedX += response * (dx / scale - this.speedX)
      this.speedY += response * (dy / scale - this.speedY)
    }
    const speed2 = this.speedX ** 2 + this.speedY ** 2
    // The current poster already expands under focus. Let that weight
    // recede before opening the lens toward another poster.
    const available = 1 - Math.min(1, 2 * focusWeight)
    this.travel =
      (available * speed2) / (speed2 + 0.001 ** 2) / (1 + speed2 / 0.025 ** 2)
    const gain = (available * Math.sqrt(speed2)) / (speed2 + 0.007 ** 2)
    const lx = this.leadX
    const ly = this.leadY
    this.previousLeadX = lx
    this.previousLeadY = ly
    this.leadX += 0.32 * (this.speedX * gain - this.leadX)
    this.leadY += 0.32 * (this.speedY * gain - this.leadY)

    // Stretch alone cannot distinguish a reversal from steady travel.
    // Braking compresses the old axis and releases the sides. The squared
    // lead keeps small corrections quiet, including near a focused poster.
    if (tracking) {
      const braking = lx * (lx - this.leadX) + ly * (ly - this.leadY)
      const turn = lx * this.leadY - ly * this.leadX
      const impulse =
        0.09 * available * Math.max(0, braking - 0.5 * Math.abs(turn))
      // A quarter turn flips the stretch axis. Carry it through the
      // diagonal on the turning side instead of collapsing through zero.
      const bend = 0.065 * available * turn
      const horizontal = lx * lx - ly * ly
      const diagonal = 2 * lx * ly
      this.vx -= impulse * horizontal + bend * diagonal
      this.vy += bend * horizontal - impulse * diagonal
    }
  }

  step(dx, dy, scale, breathOffset = 0) {
    // A bounded response keeps pointer jumps tame and breathing nearly still.
    const gain = 0.11 / (dx * dx + dy * dy + (0.02 * scale) ** 2)
    // The grid already changes zoom. Let the shoulder open sideways on
    // inhale, then relax through the same spring used for gestures.
    const breath = Math.max(-0.02, Math.min(0.02, 0.32 * breathOffset))
    const horizontal = gain * (dx * dx - dy * dy) + breath
    const diagonal = gain * 2 * dx * dy
    const ex = horizontal - this.x
    const ey = diagonal - this.y
    // Keep the first rebound, then absorb the small residual oscillation.
    const stiffness = 0.1
    const kinetic = (this.vx * this.vx + this.vy * this.vy) / stiffness
    const energy = ex * ex + ey * ey + kinetic
    const response = smooth(Math.min(1, energy / 0.035 ** 2))
    // Tight circles can drive the spring at its resonant frequency.
    const stretch = this.x ** 2 + this.y ** 2 + kinetic
    const excess = smooth(Math.min(1, Math.max(0, stretch / 0.1 ** 2 - 1)))
    const damping = 0.48 + 0.24 * response - 0.22 * excess
    this.vx = damping * this.vx + stiffness * ex
    this.vy = damping * this.vy + stiffness * ey
    this.x += this.vx
    this.y += this.vy
  }
}
