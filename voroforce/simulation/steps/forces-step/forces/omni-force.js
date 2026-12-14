// @ts-nocheck
// ^ the huge destructuring of function args causes tsc to hang
import {
  MIN_LERP_EASING_TYPES,
  clamp,
  easedMinLerp,
  lerp,
  mapRange,
  minLerp,
  smoothstep,
} from '../../../../utils'
import {
  breathTiming,
  diaphragmaticBreathing,
  previewBreath,
} from './utils/diaphragmatic-breathing'

import { PreviewMomentum } from './utils/preview-momentum'
import { SelectionMotion } from './utils/selection-motion'

const LERP_FACTOR_DEFAULT = 0.025
const BREATH_RESUME_TICKS = 36
// Shared with lattice.wgsl. Mesh Preview and Depth Select are exclusive.
const MESH_PREVIEW = 1
const ARROW_PIN = 2

const { abs, max, min, sqrt, pow } = Math

const squaredDist = (x1, y1, x2, y2) => pow(x2 - x1, 2) + pow(y2 - y1, 2)
const dist = (x1, y1, x2, y2) => sqrt(squaredDist(x1, y1, x2, y2))
const dist2d = (a, b) => dist(a.x, a.y, b.x, b.y)

const getPushRadius = (dimensions) => {
  return dimensions.get('diagonal')

  // // const dimensionsScale = 0.5
  // const dimensionsScale = 1
  // const aspect = dimensions.get('aspect')
  // const relativeAspect = aspect >= 1 ? aspect : 1 / aspect
  // const minScale = min(max(relativeAspect * 0.75, 1), 2.5)
  // let min = dimensions.get('width') * dimensionsScale
  // let max = dimensions.get('height') * dimensionsScale
  // if (min > max) [min, max] = [max, min]
  // return min(max, min * minScale)
}

export const omniForce = () => {
  let selectionMotion
  let pointerX,
    pointerY,
    pointerSpeedScale = 0,
    complementPointerSpeedScale = 1,
    verySlowPointerMod = 0,
    nextVerySlowPointerMod = 0,
    lastVerySlowPointerMod = 0,
    slowPointerMod = 0,
    easedIdlePointerMod = 1,
    easedActivePointerMod = 0,
    pointerZoomScale = 1,
    centerX,
    centerY,
    targetCenterX,
    targetCenterY,
    // latticeCenterX = originLatticeX,
    // latticeCenterY = originLatticeY,
    // centerLerp = defaultLerpFactor,
    latticeCenterX,
    latticeCenterY,
    latticeScale = 1,
    centerLerp = 1,
    primaryCell,
    primaryCellIndex,
    primaryCellCol,
    primaryCellRow,
    nextPrimaryCell,
    nextPrimaryCellIndex,
    prevPrimaryCell,
    slowIdlePrimaryCellMod = 1,
    easedSlowIdlePrimaryCellModComplement = 0,
    idlePrimaryCellMod = 1,
    primaryCellX,
    primaryCellY,
    prevPrimaryCellX,
    prevPrimaryCellY,
    secondaryCell,
    secondaryCellX,
    secondaryCellY,
    basePushDistMod = 1,
    commonPushDistMod = 1,
    commonPushXMod = 1,
    commonPushYMod = 1,
    commonOriginMod = 1,
    primaryCellPushFactor = 0,
    primaryDist,
    secondaryDist,
    centerDistRatio = 0,
    alignmentPushYModMod = 0,
    breathingStartTime,
    breathingPushMod = 1,
    minLatticeRow,
    maxLatticeRow,
    minLatticeCol,
    maxLatticeCol,
    primaryCellWeight = 0,
    primaryCellWeightPushFactor = 1,
    pushSpeedFactor = 1,
    offsetX = 0,
    offsetY = 0

  function init({
    cells,
    refreshLattice = true,
    dimensions,
    pointer,
    sharedData,
    globalConfig,
    config: {
      cellsLen = cells.length,
      primarySelector = 'focused',
      defaultLerpFactor = LERP_FACTOR_DEFAULT,
      manageWeights = false,
      primaryCellWeightPushFactorEnabled = false,
      smoothPrimaryCell = false,
      handlePointerSpeedScale = true,
      handlePointerZoomScale = true,
      breathing: {
        enabled: breathing = false,
        cycleDuration: breathingCycleDuration = 6000,
        variability: breathingVariability = 0.1,
      } = {},
      requestMediaVersions: {
        enabled: _requestMediaVersions = true,
        handleMediaSpeedLimits = handlePointerSpeedScale,
        requestMediaVersions = globalConfig.media?.enabled &&
          _requestMediaVersions,
        versionCount: mediaVersionCount = globalConfig.media?.versions
          ?.length ?? 0,
        v3ColLevelAdjacencyThreshold: mediaV3ColLevelAdjacencyThreshold = 0,
        v3RowLevelAdjacencyThreshold: mediaV3RowLevelAdjacencyThreshold = 0,
        v2ColLevelAdjacencyThreshold: mediaV2ColLevelAdjacencyThreshold = 6,
        v2RowLevelAdjacencyThreshold: mediaV2RowLevelAdjacencyThreshold = 3,
        v1ColLevelAdjacencyThreshold:
          mediaV1ColLevelAdjacencyThreshold = mediaV2ColLevelAdjacencyThreshold *
          4,
        v1RowLevelAdjacencyThreshold:
          mediaV1RowLevelAdjacencyThreshold = mediaV2RowLevelAdjacencyThreshold *
          4,
        v1SpeedLimit: mediaV1SpeedLimit = 0.5,
        v2SpeedLimit: mediaV2SpeedLimit = 0.25,
        v3SpeedLimit: mediaV3SpeedLimit = 0.25,
        versions: mediaVersions = [
          ...(mediaVersionCount > 3 &&
          mediaV3ColLevelAdjacencyThreshold > 0 &&
          mediaV3RowLevelAdjacencyThreshold > 0
            ? [
                {
                  index: 3,
                  adjacencyThreshold: {
                    col: mediaV3ColLevelAdjacencyThreshold,
                    row: mediaV3RowLevelAdjacencyThreshold,
                  },
                  speedLimit: mediaV3SpeedLimit,
                },
              ]
            : []),
          {
            index: 2,
            adjacencyThreshold: {
              col: mediaV2ColLevelAdjacencyThreshold,
              row: mediaV2RowLevelAdjacencyThreshold,
            },
            speedLimit: mediaV2SpeedLimit,
          },
          {
            index: 1,
            adjacencyThreshold: {
              col: mediaV1ColLevelAdjacencyThreshold,
              row: mediaV1RowLevelAdjacencyThreshold,
            },
            speedLimit: mediaV1SpeedLimit,
          },
        ],
        validVersions: validMediaVersions = mediaVersions.filter(
          (v) => v.adjacencyThreshold.col > 0 && v.adjacencyThreshold.row > 0,
        ),
        version: mediaVersion = mediaVersions[0],
        maxTargetVersion: maxTargetMediaVersion = mediaVersionCount - 1,
        highestSpeedLimit: mediaHighestSpeedLimit = validMediaVersions[
          validMediaVersions.length - 1
        ].speedLimit,
        vMaxSpeedLimit: mediaVMaxSpeedLimit = maxTargetMediaVersion === 3
          ? mediaV3SpeedLimit
          : mediaV2SpeedLimit,
        // dynamic but less performant fn
        // handleDynamicCellMediaVersions = (
        //   cell,
        //   speedScale,
        //   colLevelAdjacency,
        //   rowLevelAdjacency,
        // ) => {
        //   if (speedScale > mediaHighestSpeedLimit) return
        //   for (let i = 0; i < validMediaVersions.length; ++i) {
        //     mediaVersion = validMediaVersions[i]
        //
        //     if (
        //       speedScale < mediaVersion.speedLimit &&
        //       colLevelAdjacency <= mediaVersion.adjacencyThreshold.col &&
        //       rowLevelAdjacency <= mediaVersion.adjacencyThreshold.row
        //     ) {
        //       cell.targetMediaVersion = max(
        //         cell.targetMediaVersion,
        //         mediaVersion.index,
        //       )
        //       return
        //     }
        //   }
        //
        //   cell.targetMediaVersion = min(cell.targetMediaVersion, 1) // reduce res if out of range (free mipmapping)
        // },
        // hardcoded but more performant fn
        handleCellMediaVersions = (
          cell,
          speedScale,
          colLevelAdjacency,
          rowLevelAdjacency,
        ) => {
          if (handleMediaSpeedLimits && speedScale > mediaHighestSpeedLimit)
            return

          if (
            maxTargetMediaVersion >= 3 &&
            (!handleMediaSpeedLimits || speedScale < mediaV3SpeedLimit) &&
            colLevelAdjacency <= mediaV3ColLevelAdjacencyThreshold &&
            rowLevelAdjacency <= mediaV3RowLevelAdjacencyThreshold
          ) {
            cell.targetMediaVersion = 3
          } else if (
            (!handleMediaSpeedLimits || speedScale < mediaV2SpeedLimit) &&
            colLevelAdjacency <= mediaV2ColLevelAdjacencyThreshold &&
            rowLevelAdjacency <= mediaV2RowLevelAdjacencyThreshold
          ) {
            cell.targetMediaVersion = max(cell.targetMediaVersion, 2)
          } else if (
            (!handleMediaSpeedLimits || speedScale < mediaV1SpeedLimit) &&
            colLevelAdjacency <= mediaV1ColLevelAdjacencyThreshold &&
            rowLevelAdjacency <= mediaV1RowLevelAdjacencyThreshold
          ) {
            cell.targetMediaVersion = max(cell.targetMediaVersion, 1)
          } else {
            cell.targetMediaVersion = min(cell.targetMediaVersion, 1) // reduce res if out of range (free mipmapping)
          }
        },
      } = {},
      push: {
        strength: _pushStrength = 1,
        // pushStrength = _pushStrength,
        pushStrength = _pushStrength * 0.5,
        radius: pushRadius = getPushRadius(dimensions),
        pushRadiusSquared = pushRadius * pushRadius,
        radiusLimit: pushRadiusLimit = true,
        xFactor: configPushXMod = 1,
        yFactor: configPushYMod = 1,
        speedFactor: configPushSpeedFactor = 0,
        alignmentMaxLevelsX: pushAlignmentMaxLevelsX = 0,
        alignmentMaxLevelsY: pushAlignmentMaxLevelsY = 0,
        centerXStretchMod: pushCenterXStretchMod = 0,
        // centerXStretchMaxLevelsX: pushCenterXStretchMaxLevelsX = globalConfig
        //   .lattice.cols * 0.4,
        // centerXStretchMaxLevelsY: pushCenterXStretchMaxLevelsY = 12,
        centerXStretchMaxLevelsX: pushCenterXStretchMaxLevelsX = globalConfig
          .lattice.cols /* * 0.25*/,
        centerXStretchMaxLevelsY: pushCenterXStretchMaxLevelsY = globalConfig
          .lattice.rows /* * 0.25*/,
      } = {},
      lattice: {
        strength: _latticeStrength = 0.8,
        latticeStrength = _latticeStrength * 0.5,
        xFactor: latticeXFactor = 1,
        yFactor: latticeYFactor = 1,
        maxLevelsFromPrimary: latticeMaxLevelsFromPrimary = 30,
        cellWidth: latticeCellWidth = globalConfig.lattice.cellWidth,
        cellHeight: latticeCellHeight = globalConfig.lattice.cellHeight,
        cellSizeMod: latticeCellSizeMod = 1,
        cellWidthMod: latticeCellWidthMod = latticeCellSizeMod,
        cellHeightMod: latticeCellHeightMod = latticeCellSizeMod,
        latticeCellSizeX = latticeCellWidth * latticeCellSizeMod,
        latticeCellSizeY = latticeCellHeight * latticeCellSizeMod,
        cols: latticeCols = globalConfig.lattice.cols,
        rows: latticeRows = globalConfig.lattice.rows,
      } = {},
      origin: {
        strength: originStrength = 0.8,
        xFactor: originXFactor = 1,
        yFactor: originYFactor = 1,
        latticeScale: originLatticeScale = 1,
        originX: originLatticeX = globalConfig.lattice.latticeWidth / 2,
        originY: originLatticeY = globalConfig.lattice.latticeHeight / 2,
      } = {},
    } = {},
    handleEnd = () => {},
    gpu,
    handleMedia,
  }) {
    const selectPrimary = (cells) => cells[primarySelector]
    // The expanded Chaos lattice and selection have their own motion tuning.
    const smoothGestures =
      gpu &&
      globalConfig.display?.renderer?.webgpu &&
      smoothPrimaryCell &&
      handlePointerSpeedScale &&
      originLatticeScale === 1

    const renderer = globalConfig.display?.renderer
    const smoothModeChange =
      renderer?.preset === 'minimal' || renderer?.preset === 'depth'
    const responsivePreview = smoothGestures && smoothModeChange
    const momentum = new PreviewMomentum()
    const maxSpeed = globalConfig.controls?.maxSpeed ?? 10
    const meshPreview = responsivePreview && renderer.geometry === 'mesh'
    const offsetLimit = 0.032 * pushRadius
    let timing = [0, 0, 0]
    let breathOffset = 0
    let selectSpeed = 0
    let driftX = 0
    let driftY = 0

    const changingMode = !refreshLattice && smoothModeChange
    const selected = originLatticeScale > 1
    const depthSelect =
      selected &&
      renderer?.webgpu &&
      renderer.preset === 'depth' &&
      renderer.geometry !== 'mesh'
    let catchUp = 0
    if (!gpu || !renderer?.webgpu || !smoothModeChange) selectionMotion = null
    else if (!changingMode || !selectionMotion)
      selectionMotion = new SelectionMotion(selected)
    // Keep the same local grid through Select, including during zoom.
    if (!changingMode) offsetX = offsetY = 0
    // At 10x zoom a pin chasing the moving poster feeds its own displacement
    // back into the lens. Keep the settled Preview offset in grid coordinates.
    if (pointer)
      pointer.pinOffset = depthSelect && gpu ? { x: offsetX, y: offsetY } : null
    let arriving = false
    let settled = 0
    const previousBreath = breathingPushMod
    let breathTicks = changingMode ? 0 : BREATH_RESUME_TICKS
    if (!changingMode) {
      pointerX = undefined
      pointerY = undefined
      centerX = undefined
      centerY = undefined
    }
    targetCenterX = undefined
    targetCenterY = undefined
    primaryCell = undefined
    primaryCellIndex = undefined
    latticeScale = originLatticeScale

    if (typeof latticeCenterX === 'undefined') {
      latticeCenterX = originLatticeX
      latticeCenterY = originLatticeY
    }

    for (let i = 0; i < cells.length; ++i) {
      const cell = cells[i]
      cell.localWeight = cell.weight
      cell.localX = cell.x
      cell.localY = cell.y
      if (refreshLattice) {
        cell.localCol = cell.col
        cell.localRow = cell.row
        cell.localIx = cell.ix
        cell.localIy = cell.iy
      }
      // Invalidate the cache. Both force passes recompute every dependent
      // value before reading it for the next primary cell.
      cell.primaryCellIndex = undefined
    }

    function publishGpuCell(cell, pushed) {
      if (cell.index !== primaryCellIndex) {
        if (pushed && requestMediaVersions) {
          handleCellMediaVersions(
            cell,
            pointerSpeedScale,
            abs(cell.localCol - primaryCellCol),
            abs(cell.localRow - primaryCellRow),
          )
        }
        if (cell.localWeight !== 0) {
          cell.weight = cell.localWeight = minLerp(
            cell.localWeight,
            0,
            defaultLerpFactor * 4,
          )
        }
      }
      handleMedia(cell)
    }

    function force(alpha, velocityDecay) {
      handlePrimaryCellChange(alpha)
      const gesture =
        smoothGestures && primaryCell ? clamp(0, 1, pointer.speedScale ?? 0) : 0
      const arrowPin = depthSelect && pointer.keyboardPin
      forceSetup(alpha, gesture, arrowPin)
      // Breathing changes the spring every tick, even while focus is stationary.
      const spring = alpha * latticeStrength * (1 - (1 - breathingPushMod) * 5)
      if (gpu && cellsLen === cells.length) {
        selectionMotion?.step(selected)
        // At 10x zoom the grid can keep scrolling for seconds after a sweep.
        // Measure lag in unscaled grid coordinates, including Preview's offset.
        // Ramp up the return spring and retain momentum only during catch-up.
        if (arrowPin) catchUp = 0
        else if (depthSelect && primaryCell) {
          const lag = Math.hypot(
            primaryCell.localIx + offsetX - centerX,
            primaryCell.localIy + offsetY - centerY,
          )
          const target = max(
            smoothstep(0.1, 0.6, pointerSpeedScale),
            smoothstep(0.004 * pushRadius, 0.025 * pushRadius, lag),
          )
          catchUp = clamp(catchUp * 0.94, catchUp + 0.08, target)
        }
        const origin = commonOriginMod * (1 + 7 * catchUp)
        // Matches Frame in lattice.wgsl.
        const frame = new Float32Array([
          latticeCols,
          primaryCellIndex ?? -1,
          latticeMaxLevelsFromPrimary,
          spring,
          latticeCellSizeX,
          latticeCellSizeY,
          latticeXFactor,
          latticeYFactor,
          offsetX,
          offsetY,
          latticeScale,
          1 - velocityDecay + 0.32 * catchUp,
          originXFactor * origin,
          originYFactor * origin,
          latticeCenterX,
          latticeCenterY,
          pushRadius,
          pushRadiusSquared,
          commonPushDistMod,
          pushCenterXStretchMod,
          commonPushXMod,
          commonPushYMod,
          arrowPin ? 0 : primaryCellPushFactor,
          // Soften the push within two ticks of pointer travel.
          2 * maxSpeed * gesture,
          pushCenterXStretchMaxLevelsX,
          pushCenterXStretchMaxLevelsY,
          pushAlignmentMaxLevelsX,
          alignmentPushYModMod,
          arrowPin ? ARROW_PIN : meshPreview ? MESH_PREVIEW : 0,
          ...timing,
          momentum.x,
          momentum.y,
          selectionMotion?.innerDrag ?? 0,
          selectionMotion?.outerDrag ?? 0,
        ])
        const pending = gpu.step(cells, frame, publishGpuCell)
        if (pending) return pending.then(updateSharedData)
        return updateSharedData()
      }
      latticeForcePass(spring)
      mainForcePass(alpha)
      updateSharedData()
    }

    function updateSharedData() {
      sharedData.centerForceX = centerX
      sharedData.centerForceY = centerY
      // sharedData.centerForceStrengthMod = lerp(
      //   sharedData.centerForceStrengthMod,
      //   min(basePushDistMod / 1.125, 1), // todo
      //   // centerLerp,
      //   defaultLerpFactor * 4,
      // )
      sharedData.centerForceStrengthMod = basePushDistMod / 1.125
      sharedData.selectionLift = selectionMotion?.lift ?? 0
      sharedData.breathOffset = primaryCell ? breathOffset : 0
    }

    function handlePrimaryCellChange(alpha) {
      nextPrimaryCell = selectPrimary(cells)
      nextPrimaryCellIndex = nextPrimaryCell?.index
      if (nextPrimaryCellIndex !== primaryCellIndex) {
        if (responsivePreview && primaryCell && nextPrimaryCell) arriving = true
        prevPrimaryCell = primaryCell ?? nextPrimaryCell
        prevPrimaryCellX = prevPrimaryCell.localX + prevPrimaryCell.vx
        prevPrimaryCellY = prevPrimaryCell.localY + prevPrimaryCell.vy
        // prevPrimaryCellX =
        //   primaryCellX ?? prevPrimaryCell.localX + prevPrimaryCell.vx
        // prevPrimaryCellY =
        //   primaryCellX ?? prevPrimaryCell.localY + prevPrimaryCell.vy

        primaryCell = nextPrimaryCell
        primaryCellIndex = nextPrimaryCellIndex
        if (!primaryCell) return
        primaryCellCol = primaryCell.localCol
        primaryCellRow = primaryCell.localRow

        minLatticeRow = max(primaryCellRow - latticeMaxLevelsFromPrimary, 1)
        maxLatticeRow = min(
          primaryCellRow + latticeMaxLevelsFromPrimary,
          latticeRows,
        )
        minLatticeCol = max(primaryCellCol - latticeMaxLevelsFromPrimary, 1)
        maxLatticeCol = min(
          primaryCellCol + latticeMaxLevelsFromPrimary,
          latticeCols,
        )

        slowIdlePrimaryCellMod = 0
        idlePrimaryCellMod = 0
        // verySlowPointerMod = 0
        // slowPointerMod = 0
      }
    }

    function updatePrimaryCellDependentTransientCellProperties(cell) {
      cell.primaryCellIndex = primaryCellIndex

      cell.colLevelAdjacency = abs(cell.localCol - primaryCellCol)
      cell.rowLevelAdjacency = abs(cell.localRow - primaryCellRow)

      cell.latticeFalloff =
        1 -
        max(cell.colLevelAdjacency, cell.rowLevelAdjacency) /
          latticeMaxLevelsFromPrimary

      if (
        // !isPrimaryCell &&
        pushCenterXStretchMod > 0 &&
        cell.rowLevelAdjacency < pushCenterXStretchMaxLevelsY &&
        cell.colLevelAdjacency > 0 &&
        cell.colLevelAdjacency < pushCenterXStretchMaxLevelsX
      ) {
        cell.centerXStretchMod =
          pushCenterXStretchMod *
          ((cell.colLevelAdjacency / pushCenterXStretchMaxLevelsX) *
            (1 - cell.rowLevelAdjacency / pushCenterXStretchMaxLevelsY))
      } else {
        cell.centerXStretchMod = undefined
      }

      if (
        pushAlignmentMaxLevelsX > 0 &&
        secondaryCell &&
        prevPrimaryCell &&
        cell.rowLevelAdjacency === 0 &&
        cell.colLevelAdjacency < pushAlignmentMaxLevelsX
      ) {
        cell.alignmentPushYMod =
          (pushAlignmentMaxLevelsX - max(cell.colLevelAdjacency, 1)) /
          pushAlignmentMaxLevelsX
      } else {
        cell.alignmentPushYMod = undefined
      }
    }

    function forceSetup(alpha, gesture, arrowPin) {
      if (!primaryCell) return

      if (handlePointerSpeedScale) {
        pointerSpeedScale = minLerp(
          pointerSpeedScale,
          // The previous mode’s speed history can exceed the new limit.
          // Keep the complementary weight nonnegative before taking its root.
          clamp(0, 1, pointer.speedScale ?? 0),
          defaultLerpFactor * 4,
        )

        complementPointerSpeedScale = 1 - pointerSpeedScale
      }

      if (handlePointerZoomScale) {
        pointerZoomScale = minLerp(
          pointerZoomScale,
          pointer.zoom ?? 1,
          defaultLerpFactor * 4,
        )

        latticeScale = originLatticeScale * pointerZoomScale
      }

      // media loading logic for primary cell, needs to run before the other cells
      if (requestMediaVersions) {
        if (pointerSpeedScale < mediaVMaxSpeedLimit) {
          primaryCell.targetMediaVersion = max(
            primaryCell.targetMediaVersion,
            maxTargetMediaVersion,
          )
        }
      }

      slowIdlePrimaryCellMod = minLerp(
        slowIdlePrimaryCellMod,
        1,
        max(defaultLerpFactor, slowIdlePrimaryCellMod) *
          0.05 *
          complementPointerSpeedScale,
      )

      easedSlowIdlePrimaryCellModComplement = minLerp(
        easedSlowIdlePrimaryCellModComplement,
        1 - slowIdlePrimaryCellMod,
        defaultLerpFactor,
      )

      idlePrimaryCellMod = minLerp(idlePrimaryCellMod, 1, defaultLerpFactor * 4)
      // idlePrimaryCellMod = minLerp(idlePrimaryCellMod, 1, defaultLerpFactor)

      primaryCellX = primaryCell.localX + primaryCell.vx
      primaryCellY = primaryCell.localY + primaryCell.vy

      // todo tmp?
      if (smoothPrimaryCell && idlePrimaryCellMod < 1) {
        primaryCellX = lerp(prevPrimaryCellX, primaryCellX, idlePrimaryCellMod)
        primaryCellY = lerp(prevPrimaryCellY, primaryCellY, idlePrimaryCellMod)
      }

      centerX ??= primaryCellX
      centerY ??= primaryCellY
      const previousX = pointerX
      const previousY = pointerY
      pointerX = pointer?.x ?? primaryCellX
      pointerY = pointer?.y ?? primaryCellY

      if (handlePointerSpeedScale) {
        easedIdlePointerMod = minLerp(
          easedIdlePointerMod,
          pointerSpeedScale > 0 ? 0 : 1,
          defaultLerpFactor * (pointerSpeedScale > 0 ? 1 : 0.25),
        )
        easedActivePointerMod = 1 - easedIdlePointerMod

        nextVerySlowPointerMod =
          pointerSpeedScale <= 0.005 ? pointerSpeedScale / 0.005 : 1
        lastVerySlowPointerMod = verySlowPointerMod
        verySlowPointerMod = minLerp(
          verySlowPointerMod,
          nextVerySlowPointerMod,
          nextVerySlowPointerMod > verySlowPointerMod
            ? defaultLerpFactor * 2
            : defaultLerpFactor,
        )

        slowPointerMod = minLerp(
          slowPointerMod,
          pointerSpeedScale <= 0.05 ? pointerSpeedScale / 0.05 : 1,
          defaultLerpFactor,
        )

        centerLerp = easedMinLerp(
          defaultLerpFactor * 0.1,
          1,
          verySlowPointerMod,
          MIN_LERP_EASING_TYPES.easeInExpo,
          0.001,
        )
      }

      // At speed, follow the pointer instead of jumping between newly
      // focused cells. Retain the original settling behavior at rest.
      const follow = lerp(
        verySlowPointerMod * easedActivePointerMod,
        1,
        gesture,
      )
      targetCenterX = lerp(primaryCellX, pointerX, follow)
      targetCenterY = lerp(primaryCellY, pointerY, follow)

      const targetCenterDistScale =
        squaredDist(centerX, centerY, targetCenterX, targetCenterY) /
        (pushRadiusSquared * 0.00025)
      if (targetCenterDistScale > 1) {
        centerLerp = min(centerLerp * targetCenterDistScale, 1)
      }

      // Keep some damping through reversals, even for large target changes.
      let response = lerp(centerLerp, 0.62, gesture)
      // In Minimal Select the bulge also anchors the magnified lattice.
      // A focus swap can move its target by a whole poster in one tick.
      // At browsing speed allow pointer travel plus the usual settling speed.
      const minimalSelect =
        gpu &&
        renderer?.webgpu &&
        renderer.preset === 'minimal' &&
        cells.selectedIndex != null
      if (arrowPin) {
        // Controls already ease toward the new grid site. Following the
        // displaced poster here makes the zoom center chase it again.
        centerX = pointerX
        centerY = pointerY
      } else if (minimalSelect && previousX != null && previousY != null) {
        const travel = dist(previousX, previousY, pointerX, pointerY)
        const dx = targetCenterX - centerX
        const dy = targetCenterY - centerY
        const gap = max(1, Math.hypot(dx, dy))
        response = min(response, (travel + 0.0025 * pushRadius) / gap)
        // At a crawl, ease velocity as well as position. Average pointer
        // travel so spaced mouse events don't pulse the speed limit.
        // Hold the faster response through the end of a sweep. Ignore
        // travel beyond Select's 4 CSS pixels per tick on reattachment.
        selectSpeed = lerp(
          selectSpeed,
          min(4, travel),
          travel > selectSpeed ? 0.2 : 0.04,
        )
        const browsing = smoothstep(0.4, 1.5, selectSpeed)
        const slow = min(
          response,
          0.06,
          (selectSpeed + 0.00035 * pushRadius) / gap,
        )
        driftX = lerp(driftX, dx * slow, 0.24)
        driftY = lerp(driftY, dy * slow, 0.24)
        centerX += lerp(driftX, dx * response, browsing)
        centerY += lerp(driftY, dy * response, browsing)
      } else {
        centerX = minLerp(centerX, targetCenterX, response)
        centerY = minLerp(centerY, targetCenterY, response)
      }

      if (
        pointer.pinOffset &&
        pointer.trackingMouse &&
        previousX != null &&
        previousY != null
      ) {
        // At 10x zoom carry the grid with fine mouse movements. Keep the
        // cursor exact for picking and leave the offset alone when stopped.
        const moveX = pointerX - previousX
        const moveY = pointerY - previousY
        const travel = Math.hypot(moveX, moveY)
        if (travel > 0 && travel < 4) {
          // Leave room beyond the inherited Preview offset. Ease out only
          // along the direction of travel so reversing responds immediately.
          const along = (offsetX * moveX + offsetY * moveY) / travel
          const room = 1 - smoothstep(offsetLimit, 2 * offsetLimit, along)
          const carry = 0.72 * room * (1 - smoothstep(1.5, 4, travel))
          const nextX = offsetX + moveX * carry
          const nextY = offsetY + moveY * carry
          const gain = min(
            1,
            (2 * offsetLimit) / max(1, Math.hypot(nextX, nextY)),
          )
          offsetX = nextX * gain
          offsetY = nextY * gain
          pointer.pinOffset.x = offsetX
          pointer.pinOffset.y = offsetY
        }
      }

      if (responsivePreview) {
        const moveX = pointerX - (previousX ?? pointerX)
        const moveY = pointerY - (previousY ?? pointerY)
        momentum.step(moveX, moveY, maxSpeed)
        // Mesh magnifies tiny changes of position. Carry some of the local
        // grid with fine mouse movements, within the existing settling limit.
        // Ease by distance travelled so pausing doesn't unwind the gesture.
        const browsing = meshPreview && pointer.trackingMouse
        if (browsing) {
          const travel = Math.hypot(moveX, moveY)
          if (travel > 0 && travel < 0.35 * maxSpeed) {
            const carry = 0.38 * (1 - smoothstep(0.12, 0.35, travel / maxSpeed))
            const mix = min(1, (carry * travel) / offsetLimit)
            offsetX = lerp(offsetX, (moveX * offsetLimit) / travel, mix)
            offsetY = lerp(offsetY, (moveY * offsetLimit) / travel, mix)
          }
        }
        // While the pointer is parked, let the grid under the lens catch
        // up together. Pulling only the winner can fold it past its neighbors.
        const still = 1 - smoothstep(0.006, 0.04, gesture)
        settled = minLerp(settled, arriving ? still : 0, 0.2)
        if (arriving && settled > 0.01) {
          const dx = centerX - primaryCell.localIx
          const dy = centerY - primaryCell.localIy
          const gain = min(1, offsetLimit / max(1, Math.hypot(dx, dy)))
          offsetX = minLerp(offsetX, dx * gain, 0.14 * settled)
          offsetY = minLerp(offsetY, dy * gain, 0.14 * settled)
          if (settled > 0.95 && idlePrimaryCellMod > 0.99) arriving = false
        }
        // Leave fine adjustments alone. Release the displacement during
        // the next sweep, when the field is already moving.
        const release = 0.12 * smoothstep(browsing ? 0.16 : 0.08, 0.4, gesture)
        offsetX = minLerp(offsetX, 0, release)
        offsetY = minLerp(offsetY, 0, release)
      }

      latticeCenterX = centerX
      latticeCenterY = centerY

      secondaryCell =
        primaryCellIndex === pointer.indices?.[0]
          ? cells[pointer.indices[1]]
          : undefined
      if (secondaryCell) {
        secondaryCellX = secondaryCell.localX + secondaryCell.vx
        secondaryCellY = secondaryCell.localY + secondaryCell.vy

        primaryDist = squaredDist(centerX, centerY, primaryCellX, primaryCellY)
        secondaryDist = squaredDist(
          centerX,
          centerY,
          secondaryCellX,
          secondaryCellY,
        )
        centerDistRatio = secondaryDist === 0 ? 0 : primaryDist / secondaryDist
        // While the center catches up it can still be on the old side.
        // Squaring a negative weight there would inflate the new poster.
        if (minimalSelect && primaryDist >= secondaryDist) centerDistRatio = 1
      }

      primaryCellPushFactor =
        min(centerDistRatio, 1) * easedSlowIdlePrimaryCellModComplement

      if (breathing) {
        const now = performance.now()
        breathingStartTime ??= now
        // Keep phase and variation on the same clock across CPU and GPU ticks.
        const elapsed = now - breathingStartTime
        const cycles = elapsed / breathingCycleDuration
        const breath = responsivePreview
          ? previewBreath(cycles)
          : diaphragmaticBreathing(
              (elapsed % breathingCycleDuration) / breathingCycleDuration,
              { seed: Math.floor(elapsed) },
            )
        const amplitude = breathingVariability * complementPointerSpeedScale
        // Select holds the last breath. Rejoin the running cycle without
        // applying the entire phase difference on the first Preview tick.
        const mix = smoothstep(0, BREATH_RESUME_TICKS, breathTicks)
        if (breathTicks < BREATH_RESUME_TICKS) breathTicks++
        breathingPushMod = lerp(
          previousBreath,
          1 - breathingVariability + breath * amplitude,
          mix,
        )
        if (responsivePreview) {
          timing = breathTiming(cycles, breath, amplitude * mix)
          breathOffset = (breath - 0.5) * amplitude * mix
        }
      }

      if (configPushSpeedFactor > 0) {
        pushSpeedFactor = minLerp(
          pushSpeedFactor,
          lerp(
            max(complementPointerSpeedScale, 0.2),
            1,
            slowIdlePrimaryCellMod,
          ),
          defaultLerpFactor,
        )
      }

      // todo messy
      if (manageWeights) {
        primaryCellWeight =
          clamp(0, 1, (1 - centerDistRatio) ** 2) *
          // breathingPushMod ** 2 *
          breathingPushMod *
          // (1 - breathingPushMod) *
          complementPointerSpeedScale *
          pushSpeedFactor
        primaryCellWeight =
          primaryCell.weight =
          primaryCell.localWeight =
            minLerp(
              primaryCell.localWeight,
              primaryCellWeight,
              primaryCellWeight > primaryCell.localWeight
                ? defaultLerpFactor *
                    (1 +
                      2 * settled * smoothstep(0.4, 0.8, idlePrimaryCellMod)) *
                    sqrt(complementPointerSpeedScale)
                : defaultLerpFactor * 3,
            )

        if (primaryCellWeightPushFactorEnabled) {
          // primaryCellWeightPushFactor =
          //   1 + clamp(0, 0.125, mapRange(0.25, 1, 0, 0.25, primaryCellWeight))

          primaryCellWeightPushFactor = minLerp(
            primaryCellWeightPushFactor,
            1 + clamp(0, 0.125, mapRange(0.25, 1, 0, 0.25, primaryCellWeight)),
            defaultLerpFactor,
          )
        }
      }

      if (
        primaryCellRow === secondaryCell?.localRow &&
        primaryCellRow === prevPrimaryCell?.localRow
      ) {
        alignmentPushYModMod = lerp(alignmentPushYModMod, 1, defaultLerpFactor)
      } else {
        alignmentPushYModMod = 0
      }

      commonOriginMod =
        originStrength * alpha * (1 - (1 - breathingPushMod) * 3)

      basePushDistMod =
        breathingPushMod *
        pushSpeedFactor *
        primaryCellWeightPushFactor *
        pointerZoomScale
      commonPushDistMod = basePushDistMod * pushStrength * alpha
      commonPushXMod = configPushXMod * breathingPushMod
      commonPushYMod = configPushYMod * (1 - (1 - sqrt(breathingPushMod)))
    }

    function mainForcePass(alpha) {
      for (let i = 0; i < cellsLen; ++i) {
        const cell = cells[i]

        // origin force
        cell.vx +=
          ((latticeScale === 1
            ? cell.localIx
            : (cell.localIx - latticeCenterX) * latticeScale + latticeCenterX) -
            cell.localX) *
          originXFactor *
          commonOriginMod
        cell.vy +=
          ((latticeScale === 1
            ? cell.localIy
            : (cell.localIy - latticeCenterY) * latticeScale + latticeCenterY) -
            cell.localY) *
          originYFactor *
          commonOriginMod

        const isPrimaryCell = i === primaryCellIndex
        if (primaryCell) {
          let x = cell.localX + cell.vx - centerX
          let y = cell.localY + cell.vy - centerY

          let l = x * x + y * y

          if (0 < l && l < pushRadiusSquared) {
            l = sqrt(l)
            l = (pushRadius - l) / l
            l *= commonPushDistMod

            x *= l
            y *= l

            if (cell.primaryCellIndex !== primaryCellIndex) {
              updatePrimaryCellDependentTransientCellProperties(cell)
            }

            // media loading logic, might move it at some point
            if (requestMediaVersions) {
              if (!isPrimaryCell) {
                handleCellMediaVersions(
                  cell,
                  pointerSpeedScale,
                  cell.colLevelAdjacency,
                  cell.rowLevelAdjacency,
                )
              }
            }

            // push force
            let vx = x * commonPushXMod
            let vy = y * commonPushYMod

            if (cell.centerXStretchMod) {
              vx *= 1 + cell.centerXStretchMod * abs(x)
            }
            if (cell.alignmentPushYMod) {
              vy *= 1 - cell.alignmentPushYMod * alignmentPushYModMod
            }
            if (isPrimaryCell) {
              vx *= primaryCellPushFactor
              vy *= primaryCellPushFactor
            }

            cell.vx += vx
            cell.vy += vy
          }
        }

        if (cell.localWeight !== 0 && !isPrimaryCell) {
          cell.weight = cell.localWeight = minLerp(
            cell.localWeight,
            0,
            defaultLerpFactor * 4,
          )
        }

        handleEnd(cell)
      }
    }

    // Keep one row of reactions from the right. Each cell must receive its
    // bottom reaction first, as it did in the column-major traversal.
    const rightX = new Float64Array(latticeCols)
    const rightY = new Float64Array(latticeCols)

    function latticeForcePass(spring) {
      if (!primaryCell) return

      for (let row = minLatticeRow; row < maxLatticeRow; row++) {
        const offset = row * latticeCols
        const end = min(maxLatticeCol, cellsLen - offset)
        for (let col = minLatticeCol; col < end; col++) {
          const i = offset + col
          const cell = cells[i]
          if (cell.primaryCellIndex !== primaryCellIndex) {
            updatePrimaryCellDependentTransientCellProperties(cell)
          }

          // Defer the left cell's reaction only if a link below it will follow.
          const deferLeft =
            col > minLatticeCol &&
            row + 1 < maxLatticeRow &&
            i - 1 + latticeCols < cellsLen
          latticeLinkForce(
            cell,
            cells[i - 1],
            spring,
            latticeCellSizeX,
            deferLeft ? col - 1 : -1,
          )

          const top = cells[i - latticeCols]
          latticeLinkForce(cell, top, spring, latticeCellSizeY, -1)
          if (row > minLatticeRow && col + 1 < maxLatticeCol) {
            top.vx -= rightX[col]
            top.vy -= rightY[col]
          }
        }
      }
    }

    function latticeLinkForce(cell, target, spring, size, deferCol) {
      let x = target.localX + target.initialVx - cell.localX - cell.initialVx
      let y = target.localY + target.initialVy - cell.localY - cell.initialVy

      let l = sqrt(x * x + y * y)
      l = ((l - size) / l) * spring * cell.latticeFalloff
      x *= l * latticeXFactor
      y *= l * latticeYFactor

      if (deferCol >= 0) {
        rightX[deferCol] = x
        rightY[deferCol] = y
      } else {
        target.vx -= x
        target.vy -= y
      }
      cell.vx += x
      cell.vy += y
    }

    return force
  }

  return {
    init,
  }
}
