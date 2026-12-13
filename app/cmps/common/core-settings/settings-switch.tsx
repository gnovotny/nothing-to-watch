import { cn } from '../../../utils/tw'
import { Label } from '../../ui/label'
import { Switch } from '../../ui/switch'
import { HoverTooltip } from '../../ui/tooltip'

export function SettingsSwitch({
  label,
  description,
  className,
  ...props
}: {
  id: string
  label: string
  description: string
  className?: string
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <HoverTooltip description={description}>
      <div className={cn('flex items-center gap-2', className)}>
        <Switch {...props} />
        <Label htmlFor={props.id}>{label}</Label>
      </div>
    </HoverTooltip>
  )
}
