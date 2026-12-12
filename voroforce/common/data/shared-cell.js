import { isNumber } from '../../utils'

// Velocities stay local to the force simulation. Only these attributes are shared.
const FX = 0
const FY = 1
const TARGET_FX = 2
const TARGET_FY = 3
const IX = 4
const IY = 5
const ROW = 6
const COL = 7
export const CELL_ATTRIBUTE_COUNT = 8

export class SharedCell {
  subgrid
  subgridIndex
  primaryCellIndex
  colLevelAdjacency
  rowLevelAdjacency
  latticeStrengthMod
  centerXStretchMod
  alignmentPushYMod

  constructor(
    cellData,
    cellCoordsArray,
    cellAttributesArray,
    cellWeightsArray,
    dirtyWeightRows,
    cellMediaVersionsArray,
    cellIdsArray,
  ) {
    this.cellCoordsArray = cellCoordsArray
    this.cellAttributesArray = cellAttributesArray
    this.cellWeightsArray = cellWeightsArray
    this.dirtyWeightRows = dirtyWeightRows
    this.cellMediaVersionsArray = cellMediaVersionsArray
    this.cellIdsArray = cellIdsArray

    // this.id = cellData.id
    this.index = cellData.index
    this.group = cellData.group

    this.cellCoordsBaseOffset = 2 * this.index
    this.cellAttributesBaseOffset = CELL_ATTRIBUTE_COUNT * this.index
    this.targetMediaVersionIndex =
      cellMediaVersionsArray.length / 2 + this.index

    this.initialVx = 0
    this.initialVy = 0

    this.vx = 0
    this.vy = 0
    this.localX = 0
    this.localY = 0
    this.localIx = 0
    this.localIy = 0
    this.localWeight = 0
    this.localCol = 0
    this.localRow = 0
  }

  set x(v) {
    this.cellCoordsArray[this.cellCoordsBaseOffset] = v
  }

  get x() {
    return this.cellCoordsArray[this.cellCoordsBaseOffset]
  }

  set y(v) {
    this.cellCoordsArray[this.cellCoordsBaseOffset + 1] = v
  }

  get y() {
    return this.cellCoordsArray[this.cellCoordsBaseOffset + 1]
  }

  set fx(v) {
    this.cellAttributesArray[this.cellAttributesBaseOffset + FX] = isNumber(v)
      ? v
      : 0
  }

  get fx() {
    const v = this.cellAttributesArray[this.cellAttributesBaseOffset + FX]
    if (v === 0) return undefined
    return v
  }

  set fy(v) {
    this.cellAttributesArray[this.cellAttributesBaseOffset + FY] = isNumber(v)
      ? v
      : 0
  }

  get fy() {
    const v = this.cellAttributesArray[this.cellAttributesBaseOffset + FY]
    if (v === 0) return undefined
    return v
  }

  set targetFx(v) {
    this.cellAttributesArray[this.cellAttributesBaseOffset + TARGET_FX] =
      isNumber(v) ? v : 0
  }

  get targetFx() {
    const v =
      this.cellAttributesArray[this.cellAttributesBaseOffset + TARGET_FX]
    if (v === 0) return undefined
    return v
  }

  set targetFy(v) {
    this.cellAttributesArray[this.cellAttributesBaseOffset + TARGET_FY] =
      isNumber(v) ? v : 0
  }

  get targetFy() {
    const v =
      this.cellAttributesArray[this.cellAttributesBaseOffset + TARGET_FY]
    if (v === 0) return undefined
    return v
  }

  set ix(v) {
    this.cellAttributesArray[this.cellAttributesBaseOffset + IX] = v
  }

  get ix() {
    return this.cellAttributesArray[this.cellAttributesBaseOffset + IX]
  }

  set iy(v) {
    this.cellAttributesArray[this.cellAttributesBaseOffset + IY] = v
  }

  get iy() {
    return this.cellAttributesArray[this.cellAttributesBaseOffset + IY]
  }

  set row(v) {
    this.cellAttributesArray[this.cellAttributesBaseOffset + ROW] = v
  }

  get row() {
    return this.cellAttributesArray[this.cellAttributesBaseOffset + ROW]
  }

  set col(v) {
    this.cellAttributesArray[this.cellAttributesBaseOffset + COL] = v
  }

  get col() {
    return this.cellAttributesArray[this.cellAttributesBaseOffset + COL]
  }

  set mediaVersion(v) {
    this.cellMediaVersionsArray[this.index] = v
  }

  get mediaVersion() {
    return this.cellMediaVersionsArray[this.index]
  }

  set targetMediaVersion(v) {
    this.cellMediaVersionsArray[this.targetMediaVersionIndex] = v
  }

  get targetMediaVersion() {
    return this.cellMediaVersionsArray[this.targetMediaVersionIndex]
  }

  set weight(v) {
    const weight = Math.fround(v)
    if (this.cellWeightsArray[this.index] === weight) return
    this.cellWeightsArray[this.index] = weight
    // The weights texture is square, with one flag per row.
    const row = Math.floor(this.index / this.dirtyWeightRows.length)
    Atomics.store(this.dirtyWeightRows, row, 1)
  }

  get weight() {
    return this.cellWeightsArray[this.index]
  }

  set id(v) {
    this.cellIdsArray[this.index] = v
  }

  get id() {
    return this.cellIdsArray[this.index]
  }
}
