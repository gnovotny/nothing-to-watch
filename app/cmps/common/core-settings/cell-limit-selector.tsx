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
  showMobile,
}: {
  className?: string
  selectorClassName?: string
  selectorItemClassName?: string
  value?: CELL_LIMIT
  onValueChange: (value: CELL_LIMIT) => void
  showMobile: boolean
}) {
  const cellLimitItems = CELL_LIMIT_ITEMS.filter(
    (item) =>
      item.value !== CELL_LIMIT.xxs || showMobile || value === CELL_LIMIT.xxs,
  ).map((item) => ({ label: item.label, value: String(item.value) }))

  return (
    <div className={cn('flex flex-col gap-4 md:flex-row', className)}>
      <div className='flex items-center gap-2 font-semibold text-xl text-zinc-900 dark:text-white'>
        <Grid3x3Icon className='h-5 w-5 text-zinc-900 dark:text-white' />
        Films
      </div>
      <Selector
        className={cn('md:grow', selectorClassName)}
        itemClassName={cn(
          'flex items-center justify-center rounded-lg py-1 text-center text-sm leading-none md:text-xs xl:text-sm',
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
