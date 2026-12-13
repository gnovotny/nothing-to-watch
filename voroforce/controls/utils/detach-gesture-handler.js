import { PointerShakeEvent } from '../controls-events'

export class DetachGestureHandler {
  constructor(controls) {
    this.controls = controls
    this.cooldownUntil = 0
    this.reset()
  }

  detectDetachGesture() {
    return this.detectJolt() || this.detectShake()
  }

  reset() {
    this.pendingJolt = 0
    this.resetShake()
  }

  detectJolt() {
    const { options, rawSpeed, avgRawSpeedTotal } = this.controls
    const jolt = options.freezeOnJolt
    if (!jolt.enabled) return false
    // A fast sweep also starts with a spike. Give moderate spikes one
    // more sample to distinguish a short flick from sustained travel.
    if (this.pendingJolt) {
      const stopped = rawSpeed.total < this.pendingJolt * 0.35
      this.pendingJolt = 0
      return stopped
    }
    const threshold =
      Math.max(avgRawSpeedTotal, jolt.minSpeedValue) * jolt.factor
    if (rawSpeed.total <= threshold) return false
    if (rawSpeed.total > 2 * jolt.minSpeedValue * jolt.factor) return true
    this.pendingJolt = rawSpeed.total
    return false
  }

  detectShake() {
    const { options, rawSpeed } = this.controls
    const shake = options.freezeOnShake
    if (!shake.enabled) return false

    // Ignore small cross-axis wobble. Keep the last meaningful direction
    // through a brief pause at the end of a stroke.
    const threshold = Math.max(shake.minSpeed, rawSpeed.total * 0.5)
    const directionX =
      Math.abs(rawSpeed.x) > threshold ? Math.sign(rawSpeed.x) : 0
    const directionY =
      Math.abs(rawSpeed.y) > threshold ? Math.sign(rawSpeed.y) : 0
    if (!directionX && !directionY) return false
    const now = performance.now()
    if (now < this.cooldownUntil) return false
    if (now - this.lastTurn > shake.dirChangeTimeout) this.resetShake()
    if (!this.lastShakeDirectionX && !this.lastShakeDirectionY)
      this.lastTurn = now

    if (
      this.lastShakeDirectionX &&
      directionX &&
      directionX !== this.lastShakeDirectionX
    ) {
      this.lastTurn = now
      this.shakeDirectionXChangeCount++
    }
    if (
      this.lastShakeDirectionY &&
      directionY &&
      directionY !== this.lastShakeDirectionY
    ) {
      this.lastTurn = now
      this.shakeDirectionYChangeCount++
    }

    if (directionX) this.lastShakeDirectionX = directionX
    if (directionY) this.lastShakeDirectionY = directionY

    // Check if we've reached the threshold for a shake
    if (
      this.shakeDirectionXChangeCount >= shake.minShakes ||
      this.shakeDirectionYChangeCount >= shake.minShakes
    ) {
      // Trigger shake event
      this.controls.dispatchEvent(
        new PointerShakeEvent({
          pointer: this.controls.pointer,
          speed: this.controls.rawSpeed.total,
          directionXChanges: this.shakeDirectionXChangeCount,
          directionYChanges: this.shakeDirectionYChangeCount,
        }),
      )

      this.resetShake()
      this.cooldownUntil = now + shake.cooldown
      return true
    }
    return false
  }

  resetShake() {
    this.lastTurn = 0
    this.shakeDirectionXChangeCount = 0
    this.shakeDirectionYChangeCount = 0
    this.lastShakeDirectionX = null
    this.lastShakeDirectionY = null
  }
}
