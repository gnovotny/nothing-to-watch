import { distance, lerp, smoothstep } from '../utils'
import BaseControls from './base-controls'
import {
  PointerFrozenChangeEvent,
  PointerPinnedChangeEvent,
} from './controls-events'
import { getCell, getDirectionalNeighborCellIndex } from './utils/cell'
import { DebugMarker } from './utils/debug-marker'
import { DetachGestureHandler } from './utils/detach-gesture-handler'

const { pow, sqrt } = Math

const MAX_SPEED_HISTORY = 10
const RESUME_TICKS = 6
const CLICK_TOLERANCE = 6
const TAP_TOLERANCE = 10
const PINCH_SLOP = 6
const PINCH_EXIT_ZOOM = 0.08
const ARROW_REPEAT_MS = 150
const ARROW_DIRECTIONS = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
}
const WHEEL_EASE_MS = 32
const WHEEL_EXIT_PX = 40
const WHEEL_GAP_MS = 150

function distanceBetweenTouches([a, b]) {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
}

function updateAverageSpeed(history, speed) {
  history.push(speed)
  if (history.length <= MAX_SPEED_HISTORY) return 0
  history.shift()
  let sum = 0
  for (let i = 0; i < history.length; i++) sum += history[i]
  return sum / history.length
}

export default class Controls extends BaseControls {
  reset() {
    super.reset()
    this.resetTouch()
    this.cancelPress()
    this.resumeOnMove = false
    this.resumeTicks = 0
    this.gestureTicks = 0
    this.detachGestureHandler?.reset()
    this.speedHistory = []
    this.rawSpeedHistory = []
    this.position = null
    this.lastPosition = null
    this.lastRawPosition = null
    this.speed = { x: 0, y: 0, total: 0 }
    this.rawSpeed = { x: 0, y: 0, total: 0 }
    this.avgRawSpeedTotal = 0
    this.avgSpeedTotal = 0
  }

  handleConfig() {
    super.handleConfig()
    this.detachGestureHandler?.reset()
    this.options = {
      debug: this.config.debug || false,
      maxSpeed: this.config.maxSpeed || 10,
      maxSpeedPinned: this.config.maxSpeedPinned || this.config.maxSpeed || 10,
      ease: this.config.ease || 0.15,
      trackingEase: this.config.trackingEase,
      focusMargin: this.config.focusMargin ?? 0,
      easePinned: this.config.easePinned || this.config.ease || 0.15,
      interactionMaxSpeed: this.config.interactionMaxSpeed || 5,
      zoom:
        typeof this.config.zoom?.enabled === 'boolean'
          ? this.config.zoom.enabled
          : true,
      zoomMin: this.config.zoom?.min || 1,
      zoomMax: this.config.zoom?.max || 1.5,
      freezeOnJolt: {
        enabled: this.config.freezeOnJolt?.enabled || false,
        factor: this.config.freezeOnJolt?.factor || 7,
        minSpeedValue: this.config.freezeOnJolt?.minSpeedValue || 4,
      },
      freezeOnShake: {
        enabled: this.config.freezeOnShake?.enabled || false,
        minSpeed: this.config.freezeOnShake?.minSpeed || 2, // Minimum velocity to count as a shake
        dirChangeTimeout: this.config.freezeOnShake?.dirChangeTimeout || 250, // Reset after this many ms of no dir change
        minShakes: this.config.freezeOnShake?.minShakes || 3, // Minimum direction changes to trigger a shake
        cooldown: this.config.freezeOnShake?.cooldown || 2000, // Minimum time between shake events
      },
    }

    if (
      (this.options.freezeOnJolt.enabled ||
        this.options.freezeOnShake.enabled) &&
      !this.detachGestureHandler
    ) {
      this.detachGestureHandler = new DetachGestureHandler(this)
    }

    if (this.options.debug) {
      if (!this.debugMarker) this.debugMarker = new DebugMarker(this.container)
    } else if (this.debugMarker) {
      this.debugMarker.destroy()
      this.debugMarker = null
    }
  }

  handleAutoFocusCenter() {
    super.handleAutoFocusCenter()
    this.freezePointer()
  }

  handleAutoFocusUpdate() {
    if (this.cells.focused) {
      this.pinPointer()
      this.update = this.handleFirstUpdate
      return
    }

    this.handleUpdate()
  }

  handleUpdate() {
    if (this.wheelFrame != null) this.advanceWheelZoom(performance.now())
    this.handlePositions()
    this.handleCursor()

    // Wait for a brief lull and a fresh pointer event. The last few
    // strokes of a shake can still cross the focused poster.
    if (this.gestureTicks) {
      this.rawPositionIdle = true
      if (this.rawSpeed.total > this.options.freezeOnShake.minSpeed)
        this.gestureTicks = RESUME_TICKS
      else this.gestureTicks--
    }

    if (this.isDetached()) {
      if (
        this.rawPosition &&
        !this.rawPositionIdle &&
        this.avgSpeedTotal < this.options.interactionMaxSpeed
      ) {
        // only check pixels if raw position exists and is active and pointer speed is reasonable
        if (
          this.hasSelection() ||
          !this.isFrozen() ||
          distance(this.rawPosition, this.frozenPosition) < 50
        ) {
          // only check pixels if in select mode or no frozen position or the raw position is close to the frozen position
          const position = this.rawPosition
          const { x, y } = position
          this.getCellIndices(position, (index, indices) => {
            if (
              position !== this.rawPosition ||
              position.x !== x ||
              position.y !== y
            )
              return
            Object.assign(this.rawPosition, {
              index,
              indices,
            })
            if (this.cells.focusedIndex === index) {
              this.unfreezePointer()
            }
          })
        }
      }
    }

    this.pointer.keyboardPin = this.keyboardPin
    this.pointer.trackingMouse =
      !!this.rawPosition &&
      !this.isDetached() &&
      !this.isTouching &&
      !this.pointer.down
    if (!this.isFrozen()) {
      if (!this.position) return
      this.assignPointer({
        x: this.position.x,
        y: this.position.y,
        speedScale: this.avgSpeedTotal / this.options.maxSpeed,
      })
    }

    const focusMargin = this.hoverMargin()
    const position = focusMargin
      ? { x: this.pointer.x, y: this.pointer.y, focusMargin }
      : this.pointer
    this.getCellIndices(position, (index, indices) => {
      // A moving border can briefly cross the pointer after arrival.
      if (
        this.keyboardPin &&
        this.pinnedIsFocused() &&
        index !== this.cells.focusedIndex
      )
        return
      this.assignPointer({
        indices,
      })
      // The pinned poster can cross a moving border during the zoom.
      this.focusCell(this.gridPin()?.index ?? index)
    })
  }

  hoverMargin() {
    if (
      !this.options.focusMargin ||
      this.isDetached() ||
      this.isTouching ||
      this.pointer.down
    )
      return 0
    // Use current speed as well as its average so the first fast tick
    // crosses immediately, even before the history fills.
    const speed = Math.max(this.speed.total, this.avgSpeedTotal)
    return this.options.focusMargin * (1 - smoothstep(0.4, 2.5, speed))
  }

  handlePositions() {
    this.handleRawPosition()
    this.handleMainPosition()
  }

  gridPin() {
    const pin = this.pinnedPosition
    return this.pointer.pinOffset && pin?.ix != null ? pin : null
  }

  handleMainPosition() {
    let targetPosition = this.rawPosition

    if (this.pinnedPosition) {
      const pin = this.gridPin()
      const offset = this.pointer.pinOffset
      targetPosition = pin
        ? { x: pin.ix + offset.x, y: pin.iy + offset.y }
        : this.pinnedPosition
      if (this.outOfBounds(targetPosition)) {
        this.freezePointer()
        return
      }
    }

    if (!targetPosition) return

    // Process the position with capping if needed
    this.position = this.calcMainPosition(targetPosition)
    this.clampToBounds(this.position)

    this.avgSpeedTotal = updateAverageSpeed(this.speedHistory, this.speed.total)

    this.lastPosition ??= {}
    this.lastPosition.x = this.position.x
    this.lastPosition.y = this.position.y

    this.debugMarker?.updatePosition(this.position)
  }

  calcMainPosition(targetPosition) {
    // If this is the first position, just return target position
    if (!this.lastPosition) return targetPosition

    if (this.detectDetachGesture()) {
      this.freezePointer()
      this.gestureTicks = RESUME_TICKS
      return {
        x: this.lastPosition.x,
        y: this.lastPosition.y,
      }
    }

    if (this.isFrozen()) {
      this.speed.x = 0
      this.speed.y = 0
      this.speed.total = 0
      return targetPosition
    }

    // Calculate position delta
    const deltaX = targetPosition.x - this.lastPosition.x
    const deltaY = targetPosition.y - this.lastPosition.y

    const distance = sqrt(pow(deltaX, 2) + pow(deltaY, 2))

    // Small threshold to stop when extremely close
    if (distance < 0.1) {
      this.resumeTicks = 0
      this.speed.x = 0
      this.speed.y = 0
      this.speed.total = 0
      return targetPosition
    }

    let ease = this.pinnedPosition ? this.options.easePinned : this.options.ease
    let maxSpeed = this.pinnedPosition
      ? this.options.maxSpeedPinned
      : this.options.maxSpeed

    // Start from the held position and regain full speed over 100 ms.
    if (this.resumeTicks && !this.pinnedPosition) {
      maxSpeed *= smoothstep(
        0,
        RESUME_TICKS,
        RESUME_TICKS + 1 - this.resumeTicks,
      )
      this.resumeTicks--
    }

    // Keep fine adjustments quiet. Catch up over a few CSS pixels
    // without predicting past the cursor or changing the speed limit.
    if (
      this.options.trackingEase &&
      !this.isDetached() &&
      !this.isTouching &&
      !this.pointer.down
    ) {
      ease = lerp(ease, this.options.trackingEase, smoothstep(3, 8, distance))
    }

    // Calculate the movement for this frame
    let cappedDeltaX = deltaX * ease
    let cappedDeltaY = deltaY * ease

    let speed = sqrt(cappedDeltaX * cappedDeltaX + cappedDeltaY * cappedDeltaY)

    // Apply speed limit while maintaining direction
    if (speed > maxSpeed) {
      const ratio = maxSpeed / speed
      cappedDeltaX *= ratio
      cappedDeltaY *= ratio
      speed = maxSpeed
    }

    this.speed.x = cappedDeltaX
    this.speed.y = cappedDeltaY
    this.speed.total = speed

    return {
      x: this.lastPosition.x + cappedDeltaX,
      y: this.lastPosition.y + cappedDeltaY,
    }
  }

  handleRawPosition() {
    if (!this.rawPosition) return

    this.clampToBounds(this.rawPosition)

    this.assignPointer({
      rawX: this.rawPosition.x,
      rawY: this.rawPosition.y,
    })

    if (this.lastRawPosition) {
      // raw speed
      this.rawSpeed.x = this.rawPosition.x - this.lastRawPosition.x
      this.rawSpeed.y = this.rawPosition.y - this.lastRawPosition.y
      this.rawSpeed.total = sqrt(
        pow(this.rawSpeed.x, 2) + pow(this.rawSpeed.y, 2),
      )

      this.avgRawSpeedTotal = updateAverageSpeed(
        this.rawSpeedHistory,
        this.rawSpeed.total,
      )
    }

    this.lastRawPosition ??= {}
    this.lastRawPosition.x = this.rawPosition.x
    this.lastRawPosition.y = this.rawPosition.y
  }

  handleCursor() {
    let cursor
    if (this.isTouching) {
      cursor = 'default'
    } else if (this.pointer.dragging) {
      cursor = 'grabbing'
    } else if (this.isPinned() && this.hasSelection()) {
      if (this.rawIsPinned()) {
        cursor = 'zoom-out'
      } else {
        cursor = 'pointer'
      }
    } else {
      if (!this.isDetached()) {
        if (this.hasSelection()) {
          if (this.focusedIsSelected()) {
            cursor = 'zoom-out'
          } else {
            cursor = 'pointer'
          }
        } else {
          if (this.avgSpeedTotal < this.options.interactionMaxSpeed) {
            cursor = 'pointer'
          } else {
            cursor = 'default'
          }
        }
      } else {
        if (this.hasSelection()) {
          cursor = 'pointer'
          if (this.rawIsSelected()) {
            cursor = 'zoom-out'
          } else {
            cursor = 'pointer'
          }
        } else {
          cursor = 'default'
        }
      }
    }

    if (cursor) this.setCursor(cursor)
  }

  onPointerDown(e) {
    if (e.pointerType === 'touch') return
    this.stopWheelZoom()
    this.detachGestureHandler?.reset()
    if (this.isTouching) return
    this.pendingPinch = null
    super.onPointerDown(e)
    this.cancelledPress = false
    this.press = null
    this.pointer.dragging = false
    this.pointer.canDrag = this.rawIsFocused()
    if (!this.options.focusMargin || e.button !== 0 || this.isResizing) return

    // Pick the displayed frame now. Only commit the result on a click,
    // since the artwork can move under a stationary mouse while held.
    const x = this.pointer.downStartX
    const y = this.pointer.downStartY
    this.press = {
      x,
      y,
      pinOnDrag: !this.pointer.canDrag,
      pick: this.display.getPositionCellIndices({ x, y }),
    }
    this.pointer.canDrag = true
  }

  onPointerMove(e) {
    if (this.isPinching || e.pointerType === 'touch') return

    super.onPointerMove(e, this.press ? CLICK_TOLERANCE : undefined)
    if (this.press && this.pointer.down && !this.pointer.dragging) return

    if (this.resumeOnMove) {
      this.attach()
      this.resumeTicks = RESUME_TICKS
    } else if (this.isTouching) {
      this.attach()
    } else if (
      this.pointer.down &&
      (!this.pointer.canDrag || this.press?.pinOnDrag)
    ) {
      this.pinPointer(this.rawPosition)
    } else if (this.isPinned()) {
      if (this.hasSelection()) {
        if (!this.rawIsFocused()) {
          this.freezePointer()
        }
      } else {
        if (this.pinnedIsFocused()) this.freezePointer()
      }
    }
  }

  onPointerOut(event) {
    if (event.pointerType === 'touch') return
    if (event.relatedTarget && this.container.contains(event.relatedTarget))
      return
    super.onPointerOut(event)
  }

  cancelPress() {
    // Chrome can still dispatch a click after dragging out and back in.
    if (this.press) this.cancelledPress = true
    this.press = null
  }

  handlePointerOut() {
    this.resetTouch()
    this.stopWheelZoom()
    this.cancelPress()
    // Discard the exit sample and pending hover reads. Motion outside
    // the canvas must not look like a jolt on the next visit.
    this.rawPosition = undefined
    this.lastRawPosition = null
    this.rawSpeed.x = this.rawSpeed.y = this.rawSpeed.total = 0
    this.rawSpeedHistory.length = 0
    this.avgRawSpeedTotal = 0
    this.speedHistory.length = 0
    this.avgSpeedTotal = 0
    this.detachGestureHandler?.reset()
    this.pointer.dragging = false
    this.pointer.down = false
    this.pointer.canDrag = false
    if (!this.isDetached()) {
      if (this.hasSelection()) {
        this.pinPointer()
      } else {
        this.freezePointer()
      }
      this.resumeOnMove = true
    }
  }

  onPointerClick(e) {
    if (e.pointerType === 'touch' || this.isTouching) return
    const press = this.press
    this.press = null
    if (this.isPinching || this.cancelledPress) return
    if (
      this.pointer.dragging ||
      (press &&
        Math.hypot((e.clientX ?? e.x) - press.x, (e.clientY ?? e.y) - press.y) >
          CLICK_TOLERANCE)
    ) {
      this.pointer.dragging = false
      return
    }
    this.commitClick(e, press)
  }

  commitClick(e, press) {
    this.updateRawPositionFromEvent(e)

    // Readback may finish after another pointer move or a change of focus.
    const { x, y } = press ?? this.rawPosition
    const selectable = this.selectableIndex()
    // Frozen Preview uses the exact pick to navigate first. Only clicking
    // the focused poster should enter Select.
    const direct =
      this.options.focusMargin &&
      !this.isTouching &&
      (!this.isFrozen() || this.hasSelection())
    const detached = !this.isTouching && this.isDetached()
    const target = this.isFrozen() ? selectable : this.pinnedPosition?.index
    this.getCellIndices(
      { x, y },
      (index, indices) => {
        if (this.rawPosition?.x === x && this.rawPosition.y === y) {
          Object.assign(this.rawPosition, { index, indices })
        }
        // A deliberate click owns the exact pixel, even when the hover
        // margin held the previous focus or the pointer is still catching up.
        if (direct) {
          const follow =
            !this.hasSelection() && index !== this.cells.focusedIndex
          this.requestSelection({ index }, index)
          if (follow) this.pinPointer(this.cells.selected)
        } else if (detached && index !== target) {
          this.navigateToCell(index)
        } else {
          this.requestSelection({ index }, selectable)
        }
      },
      press?.pick,
    )
  }

  freezePointer(frozenPosition) {
    this.resumeOnMove = false
    this.detachGestureHandler?.reset()
    if (this.pinnedPosition) this.unpinPointer()
    this.pointer.speedScale = 0
    this.frozenPosition =
      frozenPosition ?? this.frozenPosition ?? this.savePointer()

    this.dispatchEvent(
      new PointerFrozenChangeEvent({
        frozen: true,
        pointer: this.pointer,
        frozenPosition: this.frozenPosition,
      }),
    )
    this.logger?.debug('freeze pointer')
    this.debugMarker?.updateColor('blue')
  }

  unfreezePointer() {
    if (!this.frozenPosition) return
    if (!this.lastPosition) this.lastPosition = {}
    Object.assign(this.lastPosition, this.frozenPosition)
    this.frozenPosition = null
    this.gestureTicks = 0
    this.resumeTicks = RESUME_TICKS
    this.dispatchEvent(
      new PointerFrozenChangeEvent({
        frozen: false,
        pointer: this.pointer,
      }),
    )
    this.logger?.debug('unfreeze pointer')
    this.debugMarker?.updateColor('red')
  }

  pinPointer(pinnedPosition) {
    this.keyboardPin = false
    this.resumeOnMove = false
    this.detachGestureHandler?.reset()
    this.pinnedPosition =
      pinnedPosition ?? this.pinnedPosition ?? this.cells.focused
    if (!this.pinnedPosition) return
    if (this.frozenPosition) this.unfreezePointer()
    this.dispatchEvent(
      new PointerPinnedChangeEvent({
        pinned: true,
        pointer: this.pointer,
        pinnedPosition: this.pinnedPosition,
      }),
    )
    this.logger?.debug('pin pointer')
    this.debugMarker?.updateColor('green')
  }

  unpinPointer() {
    if (!this.pinnedPosition) return
    this.keyboardPin = false
    this.pinnedPosition = null

    this.dispatchEvent(
      new PointerPinnedChangeEvent({
        pinned: false,
        pointer: this.pointer,
      }),
    )
    this.logger?.debug('unpin pointer')
    this.debugMarker?.updateColor('red')
  }

  selectableIndex() {
    return this.avgSpeedTotal < this.options.interactionMaxSpeed
      ? (this.cells.focusedIndex ?? null)
      : null
  }

  requestSelection(pointer, selectable = this.selectableIndex()) {
    this.logger?.debug('handleSelectRequest')
    let selectCellIndex
    const hasPreviousSelection = this.hasSelection()
    if (!hasPreviousSelection) {
      if (pointer.index === selectable) selectCellIndex = selectable
    } else {
      if (pointer.index !== this.cells.selectedIndex) {
        selectCellIndex = pointer.index
      } else {
        this.deselect()
      }
    }

    if (selectCellIndex != null) {
      this.selectCell(selectCellIndex)
      if (hasPreviousSelection || this.isFrozen())
        this.pinPointer(this.cells.selected)
      if (!hasPreviousSelection) this.resetZoom()
      return selectCellIndex
    }
  }

  deselect() {
    super.deselect()
  }

  deselectAndPin() {
    this.deselect()
    this.pinPointer()
  }

  navigateToCell(cellOrCellIndex) {
    const cell = getCell(cellOrCellIndex, this.cells)
    if (!cell) return

    this.pinPointer(cell)
    if (this.hasSelection()) {
      this.selectCell(cell)
    }
  }

  navigateToCellById(id) {
    return this.navigateToCell(this.cells.find((cell) => cell.id === id))
  }

  onKeyDown(e) {
    if (
      !this.hasFocus() ||
      e.defaultPrevented ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.target?.isContentEditable ||
      e.target?.closest?.('input, textarea, select, button, a, .nokey')
    )
      return

    // The displayed focus can trail a pin by several frames. Build quick
    // taps on the last destination, but never queue up automatic repeats.
    const pinned = this.cells[this.pinnedPosition?.index]
    const target = pinned ?? this.cells.focused
    const direction = ARROW_DIRECTIONS[e.code]
    const lattice = this.globalConfig.lattice
    if (direction && lattice?.enabled) {
      e.preventDefault()
      if (
        e.repeat &&
        (e.timeStamp - this.lastArrowTime < ARROW_REPEAT_MS ||
          target.index !== this.cells.focusedIndex)
      )
        return

      const index = getDirectionalNeighborCellIndex(target, direction, lattice)
      const cell = this.cells[index]
      if (!cell || this.outOfBounds(cell)) return
      this.lastArrowTime = e.timeStamp
      this.navigateToCell(cell)
      this.keyboardPin = true
    } else if (e.code === 'Space' || e.code === 'Enter') {
      e.preventDefault()
      if (e.repeat) return
      if (pinned) this.requestSelection(pinned, pinned.index)
      else this.requestSelection(this.pointer)
    }
  }

  resetTouch(completed = false) {
    if (!completed) this.pendingPinch = null
    this.isTouching = false
    this.isPinching = false
    this.tap = null
    this.pinch = null
  }

  onTouchStart(e) {
    // Own the gesture through the last lift, including on hybrid devices.
    // Suppress the browser's synthesized mouse click.
    e.preventDefault()
    this.stopWheelZoom()
    this.detachGestureHandler?.reset()
    this.pendingPinch = null
    this.isTouching = true
    if (e.touches.length === 1) {
      const { clientX: x, clientY: y } = e.touches[0]
      this.tap = {
        x,
        y,
        pick: !this.isResizing
          ? this.display.getPositionCellIndices({ x, y })
          : undefined,
      }
      return
    }
    this.tap = null
    if (this.isPinching) {
      this.pinch = null
      return
    }
    this.isPinching = true
    if (e.touches.length === 2 && this.options.zoom) {
      const [a, b] = e.touches
      const midpoint = {
        x: (a.clientX + b.clientX) / 2,
        y: (a.clientY + b.clientY) / 2,
      }
      // Capture the poster before zooming moves the artwork under the fingers.
      this.pinch = {
        start: distanceBetweenTouches(e.touches),
        zoom: this.zoom,
        midpoint,
        pick:
          !this.hasSelection() && !this.isResizing
            ? this.display.getPositionCellIndices(midpoint)
            : undefined,
      }
    }
  }

  onTouchMove(e) {
    if (!this.isTouching) return
    if (this.isPinching) {
      if (this.pinch && e.touches.length === 2)
        this.handlePinchGesture(e.touches)
      return
    }
    if (e.touches.length !== 1) return
    const touch = e.touches[0]
    if (this.tap && this.withinTap(touch)) return
    this.tap = null
    this.onPointerMove(touch)
  }

  withinTap(touch) {
    return (
      Math.hypot(touch.clientX - this.tap.x, touch.clientY - this.tap.y) <=
      TAP_TOLERANCE
    )
  }

  onTouchEnd(e) {
    // A remaining finger after a pinch must not take over the pointer.
    this.pinch = null
    if (e.touches.length) return
    const touch = e.changedTouches[0]
    const tap = this.tap && this.withinTap(touch) ? this.tap : null
    this.resetTouch(true)
    if (tap) this.commitClick(touch, tap)
  }

  handlePinchGesture(touches) {
    // Measure from the original span, independent of event rate. Crossing
    // a mode boundary consumes the gesture until both fingers lift.
    const { start, zoom } = this.pinch
    const delta = distanceBetweenTouches(touches) - start
    if (!start) return
    const travel = Math.sign(delta) * Math.max(0, Math.abs(delta) - PINCH_SLOP)
    const next = zoom + (2 * travel) / start
    const { zoomMin, zoomMax } = this.options
    this.pointer.zoom = this.zoom = Math.min(zoomMax, Math.max(zoomMin, next))
    if (this.hasSelection()) {
      if (next <= zoomMin - PINCH_EXIT_ZOOM) {
        this.pinch = null
        this.deselect()
      }
    } else if (next >= zoomMax) {
      const pinch = this.pinch
      this.pinch = null
      if (!pinch.pick) return
      this.pendingPinch = pinch
      this.getCellIndices(
        pinch.midpoint,
        (index) => {
          // A fast lift may precede readback. A cancellation or new gesture wins.
          if (this.pendingPinch !== pinch || this.hasSelection()) return
          this.pendingPinch = null
          this.selectCell(index)
          this.pinPointer(this.cells[index])
          this.resetZoom()
        },
        pinch.pick,
      )
    }
  }

  zoom = 1
  onWheel(e) {
    // Leave browser zoom and horizontal trackpad gestures alone.
    if (
      !this.options.zoom ||
      e.ctrlKey ||
      e.metaKey ||
      this.pointer.down ||
      !e.deltaY ||
      Math.abs(e.deltaX) > Math.abs(e.deltaY)
    )
      return

    const unit =
      e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1
    const pixels = e.deltaY * unit
    const { zoomMin, zoomMax } = this.options
    const next = this.zoom * 1000 - pixels
    this.zoom = Math.max(zoomMin, Math.min(zoomMax, next / 1000))

    // Select starts at minimum zoom. Require deliberate scrolling at
    // that limit so a tiny trackpad rebound can't undo a selection.
    if (this.hasSelection() && pixels > 0 && next <= zoomMin * 1000) {
      if (e.timeStamp - this.lastWheelOut > WHEEL_GAP_MS) this.wheelOut = 0
      this.lastWheelOut = e.timeStamp
      this.wheelOut += zoomMin * 1000 - next
      if (this.wheelOut >= WHEEL_EXIT_PX) {
        this.deselect()
        return
      }
    } else {
      this.wheelOut = 0
    }
    this.wheelFrame ??= performance.now()
  }

  advanceWheelZoom(now) {
    const elapsed = now - this.wheelFrame
    const remaining =
      (this.zoom - this.pointer.zoom) * Math.exp(-elapsed / WHEEL_EASE_MS)
    if (Math.abs(remaining) > 0.005) {
      this.pointer.zoom = this.zoom - remaining
      this.wheelFrame = now
      return
    }
    this.pointer.zoom = this.zoom
    this.wheelFrame = undefined
    if (!this.hasSelection() && this.zoom >= this.options.zoomMax)
      this.requestSelection(this.pointer)
  }

  stopWheelZoom() {
    this.wheelFrame = undefined
    this.wheelOut = 0
    this.zoom = this.pointer.zoom
  }

  resetZoom() {
    this.pointer.zoom = 1
    this.stopWheelZoom()
  }

  initEventListeners() {
    super.initEventListeners()
    this.initWheelEventListeners()
    this.initKeyboardEventListeners()
    // this.initOrientationEventListeners()
  }

  removeEventListeners() {
    super.removeEventListeners()
    this.removeWheelEventListeners()
    this.removeKeyboardEventListeners()
    // this.removeOrientationEventListeners()
  }

  initWheelEventListeners() {
    if (this.boundOnWheel) return
    this.boundOnWheel = this.onWheel.bind(this)
    window.addEventListener('wheel', this.boundOnWheel)
  }

  removeWheelEventListeners() {
    if (!this.boundOnWheel) return
    window.removeEventListener('wheel', this.boundOnWheel)
    this.boundOnWheel = undefined
  }

  initKeyboardEventListeners() {
    if (this.boundOnKeyDown) return
    this.boundOnKeyDown = this.onKeyDown.bind(this)
    window.addEventListener('keydown', this.boundOnKeyDown)
  }

  removeKeyboardEventListeners() {
    if (!this.boundOnKeyDown) return
    window.removeEventListener('keydown', this.boundOnKeyDown)
    this.boundOnKeyDown = undefined
  }

  onDeviceOrientation(e) {
    // TODO
  }

  initOrientationEventListeners() {
    if (this.boundOnDeviceOrientation) return
    if (typeof DeviceOrientationEvent === 'undefined') return

    this.boundOnDeviceOrientation = this.onDeviceOrientation.bind(this)

    // Request permission for iOS 13+
    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
      DeviceOrientationEvent.requestPermission()
        .then((response) => {
          if (response === 'granted') {
            window.addEventListener(
              'deviceorientation',
              this.boundOnDeviceOrientation,
            )
          }
        })
        .catch(() => {
          // Permission denied or error
        })
    } else {
      // For other devices
      window.addEventListener(
        'deviceorientation',
        this.boundOnDeviceOrientation,
      )
    }
  }

  removeOrientationEventListeners() {
    if (!this.boundOnDeviceOrientation) return
    window.removeEventListener(
      'deviceorientation',
      this.boundOnDeviceOrientation,
    )
    this.boundOnDeviceOrientation = undefined
  }

  startResize(dimensions) {
    super.startResize(dimensions)
  }

  endResize(dimensions) {
    super.endResize(dimensions)
    this.freezePointer(this.savePointer())
  }

  attach() {
    this.resumeOnMove = false
    this.unpinPointer()
    this.unfreezePointer()
  }

  isDetached() {
    return this.isFrozen() || this.isPinned()
  }

  isFrozen() {
    return this.frozenPosition
  }

  isPinned() {
    return this.pinnedPosition
  }

  pinnedIsFocused() {
    return (
      this.isPinned() && this.pinnedPosition.index === this.cells.focusedIndex
    )
  }

  rawIsFocused() {
    return this.rawPosition?.index === this.cells.focusedIndex
  }

  rawIsSelected() {
    return (
      this.hasSelection() &&
      this.rawPosition?.index === this.cells.selectedIndex
    )
  }

  rawIsPinned() {
    return (
      this.isPinned() && this.rawPosition?.index === this.pinnedPosition.index
    )
  }

  setCursor(cursor) {
    this.container.style.cursor = cursor
  }

  detectDetachGesture() {
    if (
      this.detachGestureHandler &&
      !this.isTouching &&
      !this.pointer.down &&
      !this.isDetached()
    ) {
      return this.detachGestureHandler.detectDetachGesture()
    }
  }
}
