import { CELL_LIMIT, type Engine, VOROFORCE_PRESET } from '../../../vf/consts'

export function defaultPreset(deviceType?: string) {
  return deviceType === 'mobile'
    ? VOROFORCE_PRESET.mobile
    : VOROFORCE_PRESET.minimal
}

export function defaultCellLimit(
  preset: VOROFORCE_PRESET,
  engine: Engine,
  deviceType?: string,
) {
  if (preset === VOROFORCE_PRESET.mobile) return CELL_LIMIT.xs
  const tablet =
    deviceType === 'tablet' ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  return tablet || engine === 'webgl' ? CELL_LIMIT.sm : CELL_LIMIT.md
}
