// Follow a switch with three response times on the 60 Hz simulation clock.
// Reversing mid-transition simply changes the destination of each stage.
export class SelectionMotion {
  constructor(selected) {
    this.front = this.near = this.far = Number(selected)
    this.lift = this.innerDrag = this.outerDrag = 0
  }

  step(selected) {
    const goal = Number(selected)
    if (this.far === goal && this.lift === 0) return
    const fast = selected ? 0.26 : 0.19
    const slow = selected ? 0.11 : 0.09
    this.front += fast * (goal - this.front)
    this.near += fast * (this.front - this.near)
    this.far += slow * (this.near - this.far)
    if (
      Math.abs(this.far - goal) < 0.001 &&
      Math.abs(this.front - goal) < 0.001
    ) {
      this.front = this.near = this.far = goal
    }
    // A small optical lead gives way to the actual lattice expansion.
    const lead = 0.065 * Math.max(0, this.front - this.far)
    // Let the slower zoom catch up before the print recedes.
    const response = lead > this.lift ? 0.4 : selected ? 0.035 : 0.09
    this.lift += response * (lead - this.lift)
    if (this.lift < 0.0001) this.lift = 0
    // The outer grid follows last on entry and starts first on return.
    this.innerDrag = selected ? 0.52 * (1 - this.near) : 0.72 * this.far
    this.outerDrag = selected ? 0.9 * (1 - this.far) : 0.38 * this.near
  }
}
