import { Grid3x3Icon } from 'lucide-react'
import { cn } from '../../../utils/tw'
import { CELL_LIMIT, CELL_LIMIT_ITEMS } from '../../../vf/consts'
import { Selector } from '../selector'

export function CellLimitSelector({
  className = '',
  selectorClassName = '',
  selectorItemClassName = '',
  value,
  onValueChange,
  mobile,
  max,
}: {
  className?: string
  selectorClassName?: string
  selectorItemClassName?: string
  value?: CELL_LIMIT
  onValueChange: (value: CELL_LIMIT) => void
  mobile: boolean
  max: CELL_LIMIT
}) {
  const cellLimitItems = CELL_LIMIT_ITEMS.filter(
    (item) =>
      item.value <= max &&
      (mobile || item.value >= CELL_LIMIT.sm || item.value === value),
  ).map((item) => ({ label: item.label, value: String(item.value) }))

  return (
    <div className={cn('flex flex-col gap-4 md:flex-row', className)}>
      <div className='flex items-center gap-2 font-semibold text-xl text-zinc-900 dark:text-white'>
        <Grid3x3Icon className='h-5 w-5 text-zinc-900 dark:text-white' />
        Films
      </div>
      <Selector
        className={cn('gap-2 md:grow', selectorClassName)}
        itemClassName={cn(
          'flex items-center justify-center rounded-lg px-1 py-1 text-center text-sm leading-none md:text-xs xl:text-sm',
          selectorItemClassName,
        )}
        value={String(value)}
        onValueChange={(value) => {
          onValueChange(Number.parseInt(value) as CELL_LIMIT)
        }}
        items={cellLimitItems}
      />
    </div>
  )
}
