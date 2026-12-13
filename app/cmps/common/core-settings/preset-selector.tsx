import { Settings2 } from 'lucide-react'
import { useMemo } from 'react'
import { cn } from '../../../utils/tw'
import { VOROFORCE_PRESET } from '../../../vf'
import { PRESET_ITEMS } from '../../../vf/consts'
import { Badge } from '../../ui/badge'
import { Selector, type SelectorItems } from '../selector'

type NoArray<T> = T extends Array<unknown> ? never : T

const processPresetItem = (
  presetItem: NoArray<(typeof PRESET_ITEMS)[number]>,
  chaosAvailable: boolean,
) => {
  const blocked = presetItem.id === VOROFORCE_PRESET.chaos && !chaosAvailable
  return {
    description: presetItem.description,
    disabled: blocked || presetItem.disabled,
    disabledReason: blocked ? 'Only available in WebGL' : undefined,
    label: (
      <>
        {presetItem.videoSrc && (
          <video
            className='absolute inset-0 h-full w-full object-cover object-center'
            playsInline
            autoPlay
            muted
            controls={false}
            loop
          >
            <source src={presetItem.videoSrc} type='video/webm' />
          </video>
        )}
        {presetItem.imgSrc && (
          <img
            className='absolute inset-0 h-full w-full object-cover object-center'
            src={presetItem.imgSrc}
            alt={presetItem.name}
          />
        )}
        <div className='relative z-2'>{presetItem.name}</div>
      </>
    ),
    value: presetItem.id,
    addon: presetItem.wip ? (
      <Badge className='-translate-x-1/2 -translate-y-1/2 !text-background -rotate-90 absolute top-1/2 left-0 z-5 cursor-pointer px-1 text-xxs'>
        WIP
      </Badge>
    ) : undefined,
  }
}

export function PresetSelector({
  compact = false,
  className = '',
  value,
  onValueChange,
  showMobile,
  chaosAvailable,
}: {
  compact?: boolean
  chaosAvailable: boolean
  showMobile: boolean
  className?: string
  value?: VOROFORCE_PRESET
  onValueChange: (value: VOROFORCE_PRESET) => void
}) {
  const presetItems: SelectorItems = useMemo(() => {
    return PRESET_ITEMS.filter((presetItem) => {
      return !(
        !showMobile &&
        !Array.isArray(presetItem) &&
        presetItem.id === VOROFORCE_PRESET.mobile
      )
    }).map((presetItem) => {
      return Array.isArray(presetItem)
        ? presetItem.map((subPresetItem) =>
            processPresetItem(subPresetItem, chaosAvailable),
          )
        : processPresetItem(presetItem, chaosAvailable)
    })
  }, [showMobile, chaosAvailable])

  return (
    <div className={cn('flex flex-col gap-4', className)}>
      <div className='flex items-end gap-4'>
        <div className='flex items-center gap-2 font-semibold text-xl text-zinc-900 leading-none dark:text-white'>
          <Settings2 className='h-5 w-5 text-zinc-900 dark:text-white' />
          Preset
        </div>
        {/*<p className='text-sm text-zinc-600 leading-none dark:text-zinc-300'>*/}
        {/*  You can change this later*/}
        {/*</p>*/}
      </div>
      <Selector
        itemClassName={cn(
          'light:bg-foreground text-white max-lg:landscape:py-1',
          compact && 'items-center justify-center rounded-lg px-1 py-1 text-sm',
        )}
        itemBgClassName='z-1'
        value={value}
        onValueChange={(value) => {
          onValueChange(value as VOROFORCE_PRESET)
        }}
        items={presetItems}
      />
    </div>
  )
}
