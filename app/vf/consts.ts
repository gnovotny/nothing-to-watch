export enum VOROFORCE_MODE {
  preview = 0,
  select = 1,
  intro = 2,
}

export const DEFAULT_VOROFORCE_MODE: VOROFORCE_MODE = VOROFORCE_MODE.preview

export enum VOROFORCE_PRESET {
  mobile = 'mobile',
  minimal = 'minimal',
  contours = 'contours',
  depth = 'depth',
  chaos = 'chaos',
}

export const DEFAULT_VOROFORCE_PRESET: VOROFORCE_PRESET =
  VOROFORCE_PRESET.minimal

export type Engine = 'webgpu' | 'webgl'
export type Geometry = 'voronoi' | 'mesh'

export const DEFAULT_MESH_ROUNDING = 100
export const MAX_MESH_ROUNDING = 200

export function meshRoundingValue(
  input: string | number | null | undefined,
  fallback = DEFAULT_MESH_ROUNDING,
) {
  const value =
    typeof input === 'string' && input.trim() ? Number(input) : input
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_MESH_ROUNDING
    ? value
    : fallback
}

export function supportsMesh(preset?: VOROFORCE_PRESET) {
  return (
    preset === VOROFORCE_PRESET.minimal || preset === VOROFORCE_PRESET.depth
  )
}

export type PresetItem = {
  id: VOROFORCE_PRESET
  name: string
  description: string
  videoSrc?: string
  imgSrc?: string
  wip?: boolean
  disabled?: boolean
}

export type PresetItems = Array<PresetItem | Array<PresetItem>>

export const PRESET_ITEMS: PresetItems = [
  {
    id: VOROFORCE_PRESET.mobile,
    name: 'Mobile',
    description: 'Larger posters and simpler effects for small screens.',
  },
  {
    id: VOROFORCE_PRESET.minimal,
    name: 'Minimal',
    description: 'Clean edges and subtle shading keep posters in focus.',
    // videoSrc: '/tmp.webm',
  },
  {
    id: VOROFORCE_PRESET.depth,
    name: 'Depth',
    description: 'Curved rims and shadows give each poster a recessed look.',
    // videoSrc: '/tmp.webm',
  },
  [
    {
      id: VOROFORCE_PRESET.chaos,
      name: 'Chaos',
      description: 'A looser layout with more dramatic movement.',
      wip: true,
    },
    {
      id: VOROFORCE_PRESET.contours,
      name: 'Contours',
      description: 'An experimental outline effect, currently unavailable.',
      wip: true,
      disabled: true,
    },
  ],
]

export enum CELL_LIMIT {
  xxs = 5000,
  xs = 10000,
  sm = 25000,
  md = 50000,
  lg = 100000,
  xl = 200000,
  xxl = 500000,
}

export const CELL_LIMIT_ITEMS = [
  CELL_LIMIT.xxs,
  CELL_LIMIT.xs,
  CELL_LIMIT.sm,
  CELL_LIMIT.md,
  CELL_LIMIT.lg,
  CELL_LIMIT.xl,
  CELL_LIMIT.xxl,
].map((value) => ({ value, label: `${value / 1000}k` }))

export const OBSCURE_VISUAL_DEFECTS = true
