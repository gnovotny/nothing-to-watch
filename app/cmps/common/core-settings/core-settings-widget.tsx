import { Cpu, Shapes } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'

import { canStartWebGPU } from '√/webgpu/compute'
import { THEME } from '../../../consts'
import { useShallowState } from '../../../store'
import { cn } from '../../../utils/tw'
import { VOROFORCE_PRESET, renderingOptions } from '../../../vf'
import {
  CELL_LIMIT,
  CELL_LIMIT_ITEMS,
  DEFAULT_MESH_ROUNDING,
  type Engine,
  MAX_MESH_ROUNDING,
  meshRoundingValue,
  supportsMesh,
} from '../../../vf/consts'
import { Badge } from '../../ui/badge'
import { Button, type ButtonProps } from '../../ui/button'
import { Label } from '../../ui/label'
import { HoverTooltip } from '../../ui/tooltip'
import { AnimateDimensionsChange } from '../animate-dimensions-change'
import { FadeTransition } from '../fade-transition'
import { Selector } from '../selector'
import { CellLimitSelector } from './cell-limit-selector'
import { defaultCellLimit, defaultPreset } from './defaults'
import { PresetSelector } from './preset-selector'
import { SettingsSwitch } from './settings-switch'

function SettingsGroup({
  title,
  children,
}: { title: string; children: ReactNode }) {
  return (
    <fieldset className='min-w-0 max-md:contents md:flex md:flex-col md:items-start md:gap-2'>
      <legend className='mb-2 font-semibold text-muted-foreground text-xs max-md:sr-only'>
        {title}
      </legend>
      {children}
    </fieldset>
  )
}

export function CoreSettingsWidget({
  children,
  voronoiControls,
  devTools,
  showEngine = false,
  className = '',
  onSubmit,
  submitLabel = 'Apply',
  submitProps,
  submitVisibility = 'dirty',
}: {
  children?: ReactNode
  voronoiControls?: ReactNode
  devTools?: ReactNode
  showEngine?: boolean
  className?: string
  onSubmit?: () => void
  submitLabel?: string | ReactNode
  submitProps?: ButtonProps
  submitVisibility?: 'dirty' | 'always'
}) {
  const {
    userConfig,
    setUserConfig,
    deviceType,
    setStorePreset,
    storePreset,
    storeEngine,
    storeGeometry,
    storeRounding,
    setStoreRounding,
    setStoreGeometry,
    renderer,
    gpuFailed,
    setStoreEngine,
    setStoreCellLimit,
    storeCellLimit,
    theme,
    setTheme,
  } = useShallowState((state) => ({
    userConfig: state.userConfig,
    setUserConfig: state.setUserConfig,
    setStorePreset: state.setPreset,
    storePreset: state.preset,
    storeEngine: state.engine,
    storeGeometry: state.geometry,
    storeRounding: state.meshRounding,
    setStoreRounding: state.setMeshRounding,
    setStoreGeometry: state.setGeometry,
    setStoreEngine: state.setEngine,
    gpuFailed:
      !!state.config?.display.renderer?.webgpu &&
      state.voroforce?.canvas.dataset.renderer !== 'webgpu',
    renderer: state.voroforce
      ? (state.voroforce.canvas.dataset.renderer ?? 'webgl')
      : undefined,
    setStoreCellLimit: state.setCellLimit,
    storeCellLimit:
      state.cellLimit ??
      CELL_LIMIT_ITEMS.find(
        (item) => item.value === state.voroforce?.cells.length,
      )?.value,
    deviceType: state.ua.getDevice().type,
    theme: state.theme,
    setTheme: state.setTheme,
  }))

  const pickerLayout =
    showEngine && 'md:grid md:grid-cols-[8rem_1fr] md:items-center'
  const phone = deviceType === 'mobile'
  const [preset, setPreset] = useState(storePreset ?? defaultPreset(deviceType))
  const [chosenLimit, setCellLimit] = useState(storeCellLimit)
  const [geometry, setGeometry] = useState(storeGeometry)
  const [rounding, setRounding] = useState(String(storeRounding))
  const meshRounding = meshRoundingValue(rounding, storeRounding)
  const [supported, setSupported] = useState<boolean | undefined>(
    renderer === 'webgpu'
      ? true
      : gpuFailed || !('gpu' in navigator) || !navigator.gpu
        ? false
        : undefined,
  )
  useEffect(() => {
    if (supported === undefined) void canStartWebGPU().then(setSupported)
  }, [supported])
  const [engine, setEngine] = useState<Engine>(
    renderer === 'webgl' || renderer === 'webgpu' ? renderer : storeEngine,
  )
  const activeEngine = supported === false ? 'webgl' : engine
  const maxLimit = activeEngine === 'webgl' ? CELL_LIMIT.md : CELL_LIMIT.xxl
  const cellLimit = Math.min(
    maxLimit,
    chosenLimit ?? defaultCellLimit(preset, activeEngine, deviceType),
  )
  const meshAvailable = supportsMesh(preset) && activeEngine === 'webgpu'
  const activeGeometry = meshAvailable ? geometry : 'voronoi'
  const [initial] = useState(() => {
    const options = renderingOptions(
      new URLSearchParams(window.location.search),
      userConfig,
    )
    return {
      preset,
      geometry,
      engine,
      cellLimit,
      fastDepth: options.fastDepth,
      fullResolution: options.resolution === 'full',
    }
  })
  const [fastDepth, setFastDepth] = useState(initial.fastDepth)
  const [fullResolution, setFullResolution] = useState(initial.fullResolution)
  const showDepth =
    activeEngine === 'webgpu' && preset === VOROFORCE_PRESET.depth
  const showResolution =
    activeEngine === 'webgpu' && activeGeometry === 'voronoi'
  const depthChanged = showDepth && fastDepth !== initial.fastDepth
  const resolutionChanged =
    showResolution && fullResolution !== initial.fullResolution
  const isDirty =
    depthChanged ||
    resolutionChanged ||
    engine !== initial.engine ||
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
      {showEngine && (
        <div className={cn('flex items-center gap-4', pickerLayout)}>
          <div className='flex items-center gap-2 font-semibold text-xl leading-none'>
            <Cpu className='h-5 w-5' />
            Engine
          </div>
          <Selector
            className='grow flex-row'
            itemClassName='items-center justify-center rounded-lg py-1 text-sm max-md:px-2'
            value={activeEngine}
            items={[
              {
                value: 'webgpu',
                label: 'WebGPU',
                description: 'State of the art',
                disabled: !supported,
                disabledReason:
                  supported === undefined
                    ? 'Checking WebGPU support'
                    : 'WebGPU is unavailable or unsupported on this device',
              },
              {
                value: 'webgl',
                label: 'WebGL',
                description: 'Fallback',
              },
            ]}
            onValueChange={(value) => {
              setEngine(value === 'webgpu' ? 'webgpu' : 'webgl')
              if (value === 'webgpu' && preset === VOROFORCE_PRESET.chaos)
                setPreset(VOROFORCE_PRESET.minimal)
            }}
          />
        </div>
      )}
      <PresetSelector
        compact={showEngine}
        chaosAvailable={
          activeEngine === 'webgl' && activeGeometry === 'voronoi'
        }
        className={cn('max-md:hidden', pickerLayout)}
        value={preset}
        onValueChange={(next) => {
          if (
            preset === VOROFORCE_PRESET.mobile &&
            next !== preset &&
            cellLimit < CELL_LIMIT.sm
          )
            setCellLimit(CELL_LIMIT.sm)
          setPreset(next)
        }}
        showMobile={phone || preset === VOROFORCE_PRESET.mobile}
      />
      {activeEngine === 'webgpu' && (
        <div
          className={cn('flex items-center gap-4 max-md:hidden', pickerLayout)}
        >
          <div className='flex items-center gap-2 font-semibold text-xl leading-none'>
            <Shapes className='h-5 w-5' />
            Geometry
          </div>
          <Selector
            className='grow'
            itemClassName='items-center justify-center rounded-lg py-1 text-sm'
            value={activeGeometry}
            items={[
              {
                value: 'voronoi',
                label: 'Voronoi',
                description: 'Organic cells',
              },
              {
                value: 'mesh',
                label: (
                  <div className='flex items-center gap-2'>
                    Mesh
                    <Badge className='pointer-events-none rounded px-0.75 py-0 font-bold text-[0.5625rem] tracking-wide'>
                      NEW
                    </Badge>
                  </div>
                ),
                className:
                  meshAvailable && activeGeometry !== 'mesh'
                    ? 'settings-pulse rounded-lg [--pulse-strength:0.55] [--pulse-width:1.06]'
                    : undefined,
                description: 'Flexible grid',
                disabled: !meshAvailable,
                disabledReason: 'Only available with Minimal and Depth',
              },
            ]}
            onValueChange={(value) =>
              setGeometry(value === 'mesh' ? 'mesh' : 'voronoi')
            }
          />
        </div>
      )}
      <CellLimitSelector
        className={cn('max-md:hidden', pickerLayout)}
        max={maxLimit}
        value={cellLimit}
        onValueChange={setCellLimit}
        mobile={preset === VOROFORCE_PRESET.mobile}
      />
      {children && (
        <fieldset
          className={cn(
            'grid min-w-0 grid-cols-2 gap-x-3 gap-y-2 border-foreground/15 border-t pt-3',
            (showDepth || showResolution) && 'md:grid-cols-[1fr_1.2fr_1fr]',
          )}
          aria-label='Additional settings'
        >
          <SettingsGroup title='View'>{children}</SettingsGroup>
          {(showDepth || showResolution) && (
            <SettingsGroup title='Rendering'>
              {showDepth && (
                <SettingsSwitch
                  id='fast-depth'
                  label='Fast Depth'
                  description='Simplify depth effects for smoother motion.'
                  checked={fastDepth}
                  onCheckedChange={setFastDepth}
                />
              )}
              {showResolution && (
                <SettingsSwitch
                  id='full-resolution'
                  label='Full resolution'
                  description='Keep full detail during motion. May reduce frame rate.'
                  checked={fullResolution}
                  onCheckedChange={setFullResolution}
                />
              )}
            </SettingsGroup>
          )}
          <SettingsGroup title='Tools'>
            {activeGeometry === 'voronoi' && voronoiControls}
            {devTools}
          </SettingsGroup>
          {activeGeometry === 'mesh' && (
            <HoverTooltip
              description={`0 square · 50 classic · ${DEFAULT_MESH_ROUNDING} default · ${MAX_MESH_ROUNDING} maximum`}
            >
              <div className='col-span-full flex items-center gap-3 max-md:hidden'>
                <Label htmlFor='mesh-rounding'>Mesh rounding</Label>
                <input
                  id='mesh-rounding'
                  type='range'
                  min={0}
                  max={MAX_MESH_ROUNDING}
                  value={meshRounding}
                  onChange={(event) => setRounding(event.target.value)}
                  className='h-4 min-w-0 flex-1 cursor-pointer accent-current'
                />
                <input
                  aria-label='Mesh rounding value'
                  type='number'
                  min={0}
                  max={MAX_MESH_ROUNDING}
                  value={rounding}
                  onChange={(event) => setRounding(event.target.value)}
                  onBlur={() => setRounding(String(meshRounding))}
                  className='w-15 rounded-md border border-current/30 bg-transparent px-1 text-right text-sm tabular-nums'
                />
              </div>
            </HoverTooltip>
          )}
        </fieldset>
      )}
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
            if (theme === THEME.light && preset !== VOROFORCE_PRESET.minimal) {
              setTheme(THEME.dark)
            }
            // Applied settings take precedence on the next reload.
            const url = new URL(window.location.href)
            if (url.searchParams.get('preset') === 'mesh')
              url.searchParams.delete('depth')
            if (showEngine) {
              url.searchParams.delete('renderer')
              url.searchParams.delete('simulation')
              if (depthChanged || resolutionChanged) {
                const next = { ...userConfig }
                if (depthChanged) {
                  url.searchParams.delete('depthMode')
                  next.fastDepth = fastDepth
                }
                if (resolutionChanged) {
                  url.searchParams.delete('resolution')
                  next.fullResolution = fullResolution
                }
                setUserConfig(next)
              }
              setStoreEngine(activeEngine)
            }
            url.searchParams.delete('preset')
            url.searchParams.delete('geometry')
            url.searchParams.delete('meshRounding')
            if (
              cellLimit !== initial.cellLimit ||
              Number(url.searchParams.get('cells')) > maxLimit
            )
              url.searchParams.delete('cells')
            window.history.replaceState(window.history.state, '', url)
            setStoreGeometry(
              preset === VOROFORCE_PRESET.chaos ? 'voronoi' : geometry,
            )
            setStoreRounding(meshRounding)
            setStorePreset(preset)
            setStoreCellLimit(cellLimit)
            onSubmit?.()
          }}
          size='lg'
          disabled={!renderer && supported === undefined}
          {...submitProps}
          className={cn(
            'settings-pulse relative w-full cursor-pointer text-lg',
            submitProps?.className,
          )}
        >
          {submitLabel}
        </Button>
      </FadeTransition>
    </AnimateDimensionsChange>
  )
}
