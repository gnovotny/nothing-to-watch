export class SharedData {
  constructor(data) {
    this.data = data
  }

  set pointer(p) {
    this.data[0] = p.x
    this.data[1] = p.y
    this.data[2] = p.index !== undefined ? p.index : -1
  }

  get pointer() {
    return {
      x: this.data[0],
      y: this.data[1],
      index: this.data[2] !== -1 ? this.data[2] : undefined,
    }
  }

  get centerForceX() {
    return this.data[8]
  }

  set centerForceX(value) {
    this.data[8] = value
  }

  get centerForceY() {
    return this.data[9]
  }

  set centerForceY(value) {
    this.data[9] = value
  }

  get centerForceStrengthMod() {
    return this.data[10]
  }

  set centerForceStrengthMod(value) {
    this.data[10] = value
  }

  get breathOffset() {
    return this.data[11]
  }

  set breathOffset(value) {
    this.data[11] = value
  }
}
