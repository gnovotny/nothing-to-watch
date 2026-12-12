import { Shapes } from 'lucide-react'
import { type ReactNode, useState } from 'react'

import { THEME } from '../../../consts'
import { useMediaQuery } from '../../../hooks/use-media-query'
import { useShallowState } from '../../../store'
import { isDefined } from '../../../utils/misc'
import { down } from '../../../utils/mq'
import { cn } from '../../../utils/tw'
import { VOROFORCE_PRESET } from '../../../vf'
import {
  CELL_LIMIT,
  CELL_LIMIT_ITEMS,
  DEFAULT_MESH_ROUNDING,
  DEVICE_CLASS,
  MAX_MESH_ROUNDING,
  PRESET_ITEMS,
  type PresetItem,
  meshRoundingValue,
  supportsMesh,
} from '../../../vf/consts'
import { Button, type ButtonProps } from '../../ui/button'
import { AnimateDimensionsChange } from '../animate-dimensions-change'
import { FadeTransition } from '../fade-transition'
import { Selector } from '../selector'
import { CellLimitSelector } from './cell-limit-selector'
import { PresetSelector } from './preset-selector'

export function CoreSettingsWidget({
  className = '',
  onSubmit,
  submitLabel = 'Apply',
  submitProps,
  submitVisibility = 'dirty',
}: {
  className?: string
  onSubmit?: () => void
  submitLabel?: string | ReactNode
  submitProps?: ButtonProps
  submitVisibility?: 'dirty' | 'always'
}) {
  const {
    storeDeviceClass,
    estimatedDeviceClass,
    setStorePreset,
    storePreset,
    storeGeometry,
    storeRounding,
    setStoreRounding,
    setStoreGeometry,
    renderer,
    setStoreCellLimit,
    storeCellLimit,
    theme,
    setTheme,
  } = useShallowState((state) => ({
    setStorePreset: state.setPreset,
    storePreset: state.preset,
    storeGeometry: state.geometry,
    storeRounding: state.meshRounding,
    setStoreRounding: state.setMeshRounding,
    setStoreGeometry: state.setGeometry,
    renderer: state.voroforce
      ? (state.voroforce.canvas.dataset.renderer ?? 'webgl')
      : undefined,
    setStoreCellLimit: state.setCellLimit,
    storeCellLimit:
      state.cellLimit ??
      CELL_LIMIT_ITEMS.find(
        (item) => item.value === state.voroforce?.cells.length,
      )?.value,
    storeDeviceClass: state.deviceClass,
    estimatedDeviceClass: state.estimatedDeviceClass,
    theme: state.theme,
    setTheme: state.setTheme,
  }))

  const deviceClass = isDefined(storeDeviceClass)
    ? storeDeviceClass
    : estimatedDeviceClass

  const isSmallScreen = useMediaQuery(down('md'))

  const [preset, setPreset] = useState<VOROFORCE_PRESET | undefined>(
    storePreset ??
      (isSmallScreen
        ? deviceClass === DEVICE_CLASS.mobile
          ? VOROFORCE_PRESET.mobile
          : VOROFORCE_PRESET.minimal
        : isDefined(deviceClass)
          ? (
              PRESET_ITEMS.filter(
                (p) =>
                  !Array.isArray(p) &&
                  (p.id !== VOROFORCE_PRESET.mobile ||
                    deviceClass === DEVICE_CLASS.mobile),
              ) as PresetItem[]
            ).find((p) =>
              isDefined(p.recommendedDeviceClass)
                ? p.recommendedDeviceClass <= deviceClass
                : true,
            )?.id
          : undefined),
  )

  const [cellLimit, setCellLimit] = useState<CELL_LIMIT | undefined>(
    storeCellLimit ??
      (isSmallScreen
        ? deviceClass === DEVICE_CLASS.mobile
          ? CELL_LIMIT.xxs
          : CELL_LIMIT.xs
        : isDefined(deviceClass)
          ? CELL_LIMIT_ITEMS.findLast(
              (p) =>
                !p.doNotRecommend &&
                (isDefined(p.recommendedDeviceClass)
                  ? p.recommendedDeviceClass <= deviceClass
                  : true),
            )?.value
          : undefined),
  )

  const [geometry, setGeometry] = useState(storeGeometry)
  const [rounding, setRounding] = useState(String(storeRounding))
  const meshRounding = meshRoundingValue(rounding, storeRounding)
  const meshAvailable =
    supportsMesh(preset) &&
    'gpu' in navigator &&
    !!navigator.gpu &&
    renderer !== 'webgl' &&
    new URLSearchParams(window.location.search).get('renderer') !== 'webgl'
  const [initial] = useState({ preset, geometry, cellLimit })
  const isDirty =
    preset !== initial.preset ||
    geometry !== initial.geometry ||
    meshRounding !== storeRounding ||
    cellLimit !== initial.cellLimit
  const [isSubmitted, setIsSubmitted] = useState(false)

  return (
    <AnimateDimensionsChange
      axis='height'
      className='overflow-visible'
      innerClassName={cn('flex flex-col gap-4', className)}
    >
      <PresetSelector
        className='max-md:hidden'
        value={preset}
        onValueChange={setPreset}
        deviceClass={deviceClass}
      />
      <div className='flex items-center gap-4 max-md:hidden'>
        <div className='flex items-center gap-2 font-semibold text-xl leading-none'>
          <Shapes className='h-5 w-5' />
          Geometry
        </div>
        <Selector
          key={String(meshAvailable)}
          className='grow'
          itemClassName='items-center justify-center rounded-lg py-1 text-sm'
          defaultValue={meshAvailable ? geometry : 'voronoi'}
          items={[
            { value: 'voronoi', label: 'Voronoi' },
            { value: 'mesh', label: 'Mesh', disabled: !meshAvailable },
          ]}
          onValueChange={(value) =>
            setGeometry(value === 'mesh' ? 'mesh' : 'voronoi')
          }
        />
      </div>
      {meshAvailable && geometry === 'mesh' && (
        <div className='space-y-1 max-md:hidden'>
          <div className='flex items-center gap-3'>
            <label htmlFor='mesh-rounding' className='font-semibold'>
              Mesh rounding
            </label>
            <input
              id='mesh-rounding'
              type='range'
              min={0}
              max={MAX_MESH_ROUNDING}
              value={meshRounding}
              onChange={(event) => setRounding(event.target.value)}
              className='min-w-0 flex-1 cursor-pointer accent-current'
            />
            <input
              aria-label='Mesh rounding value'
              type='number'
              min={0}
              max={MAX_MESH_ROUNDING}
              value={rounding}
              onChange={(event) => setRounding(event.target.value)}
              onBlur={() => setRounding(String(meshRounding))}
              className='w-18 rounded-md border border-current/30 bg-transparent px-2 py-1 text-right tabular-nums'
            />
          </div>
          <p className='text-right text-xs opacity-75'>
            0 square · 50 classic · {DEFAULT_MESH_ROUNDING} default ·{' '}
            {MAX_MESH_ROUNDING} maximum
          </p>
        </div>
      )}
      <CellLimitSelector
        className='max-md:hidden'
        value={cellLimit}
        onValueChange={setCellLimit}
        deviceClass={deviceClass}
      />
      <FadeTransition
        transitionOptions={{
          initialEntered: submitVisibility === 'always',
          timeout: 0,
        }}
        visible={submitVisibility === 'always' || isDirty}
      >
        <Button
          onClick={() => {
            if (isSubmitted) return
            setIsSubmitted(true)
            const newPreset = isDefined(preset)
              ? preset
              : VOROFORCE_PRESET.minimal
            if (
              theme === THEME.light &&
              newPreset !== VOROFORCE_PRESET.minimal
            ) {
              setTheme(THEME.dark)
            }
            // Applied settings take precedence on the next reload.
            const url = new URL(window.location.href)
            if (url.searchParams.get('preset') === 'mesh')
              url.searchParams.delete('depth')
            url.searchParams.delete('preset')
            url.searchParams.delete('geometry')
            url.searchParams.delete('meshRounding')
            if (cellLimit !== initial.cellLimit)
              url.searchParams.delete('cells')
            window.history.replaceState(window.history.state, '', url)
            setStoreGeometry(geometry)
            setStoreRounding(meshRounding)
            setStorePreset(newPreset)
            setStoreCellLimit(isDefined(cellLimit) ? cellLimit : CELL_LIMIT.sm)
            onSubmit?.()
          }}
          size='lg'
          disabled={
            !isSmallScreen && (!isDefined(preset) || !isDefined(cellLimit))
          }
          {...submitProps}
          className={cn(
            'w-full cursor-pointer text-lg',
            submitProps?.className,
          )}
        >
          {submitLabel}
        </Button>
      </FadeTransition>
    </AnimateDimensionsChange>
  )
}
