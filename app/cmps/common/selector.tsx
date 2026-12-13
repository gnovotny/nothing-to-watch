import {
  Item as RadioGroupPrimitiveItem,
  Root as RadioGroupPrimitiveRoot,
} from '@radix-ui/react-radio-group'
import { Check } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { cn } from '../../utils/tw'
import { Label } from '../ui/label'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../ui/tooltip'

export type SelectorItem = {
  value: string
  label: ReactNode | string
  disabled?: boolean
  description?: string
  disabledReason?: string
  addon?: ReactNode | string
  className?: string
}

export type SelectorItems = Array<SelectorItem | Array<SelectorItem>>

function SelectorItem({
  value,
  item,
  className = '',
  bgClassName = '',
}: {
  value: string | undefined
  item: SelectorItem
  className?: string
  bgClassName?: string
  onValueChange?: (value: string) => void
}) {
  const itemValue = String(item.value)
  const isSelected = value === itemValue

  const [open, setOpen] = useState(false)
  const description = (item.disabled && item.disabledReason) || item.description

  const option = (
    <div
      className={cn(
        'group relative flex-1',
        {
          'cursor-not-allowed opacity-30 [&>div]:pointer-events-none':
            item.disabled,
        },
        item.className,
      )}
    >
      <Label
        htmlFor={itemValue}
        className={cn(
          'relative flex size-full cursor-pointer flex-col overflow-hidden rounded-xl border-2 p-4 transition-all',
          'font-semibold text-lg text-zinc-900 dark:text-white',
          {
            'cursor-not-allowed': item.disabled,
            'border-input dark:border-zinc-800': !isSelected,
            'hover:border-input dark:hover:border-zinc-700':
              !isSelected && !item.disabled,
            'border-zinc-900 dark:border-white': isSelected,
          },
          className,
        )}
      >
        <div
          className={cn(
            '-z-1 absolute inset-0 h-full w-full',
            {
              'bg-zinc-50/25 dark:bg-zinc-800/50': isSelected,
            },
            bgClassName,
          )}
        />
        <RadioGroupPrimitiveItem
          id={itemValue}
          value={itemValue}
          className='sr-only'
          disabled={item.disabled}
        />
        {item.label}
      </Label>
      <div
        className={cn(
          '-top-2.5 -right-2.5 absolute z-10 transition-opacity duration-300',
          {
            'opacity-0': !isSelected,
          },
        )}
      >
        <span className='flex h-5 w-5 items-center justify-center rounded-full bg-zinc-900 dark:bg-white'>
          <Check className='h-3.5 w-3.5 text-white dark:text-zinc-900' />
        </span>
      </div>
      {item.addon}
    </div>
  )
  if (!description) return option
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip
        open={!isSelected && open}
        onOpenChange={setOpen}
        disableHoverableContent
      >
        <TooltipTrigger asChild onFocus={(event) => event.preventDefault()}>
          {option}
        </TooltipTrigger>
        <TooltipContent className='pointer-events-none z-80 max-w-64 leading-[1.15]'>
          {description}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

export function Selector({
  className = '',
  itemClassName = '',
  itemBgClassName = '',
  items,
  value,
  onValueChange,
}: {
  className?: string
  itemClassName?: string
  itemBgClassName?: string
  items: SelectorItems
  value?: string
  onValueChange?: (value: string) => void
}) {
  return (
    <RadioGroupPrimitiveRoot
      value={value}
      onValueChange={onValueChange}
      className={cn('flex flex-col gap-4 md:flex-row', className)}
    >
      {items.map((item, index) => {
        if (Array.isArray(item)) {
          return (
            <div
              key={`item-group-${String(index)}`}
              className='flex flex-1 flex-row gap-4 md:flex-col'
            >
              {item.map((i) => (
                <SelectorItem
                  key={String(i.value)}
                  value={value}
                  item={i}
                  className={itemClassName}
                  bgClassName={itemBgClassName}
                />
              ))}
            </div>
          )
        }
        return (
          <SelectorItem
            key={String(item.value)}
            value={value}
            item={item}
            className={itemClassName}
            bgClassName={itemBgClassName}
          />
        )
      })}
    </RadioGroupPrimitiveRoot>
  )
}
