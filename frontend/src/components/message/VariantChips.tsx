import { memo } from 'react'
import { cn } from '@/lib/utils'
import { SessionMenuItem } from './AgentPickerList'

const chipClassName = (mobile: boolean) =>
  cn(
    'inline-flex shrink-0 items-center justify-center rounded-md border text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
    mobile ? 'min-h-9 px-3' : 'h-7 px-2',
  )

const chipTone = (selected: boolean) =>
  selected
    ? 'border-primary bg-primary text-primary-foreground'
    : 'border-border/60 text-muted-foreground hover:border-foreground/30 hover:text-foreground'

interface VariantChipsProps {
  availableVariants: string[]
  currentVariant: string | undefined
  onSelect: (variant: string | undefined) => void
  mobile?: boolean
}

export const VariantChips = memo(function VariantChips({
  availableVariants,
  currentVariant,
  onSelect,
  mobile = false,
}: VariantChipsProps) {
  return (
    <div className="flex flex-wrap gap-1 px-2">
      <SessionMenuItem
        role="menuitemradio"
        checked={currentVariant === undefined}
        onSelect={() => onSelect(undefined)}
        className={cn(chipClassName(mobile), chipTone(currentVariant === undefined))}
      >
        Default
      </SessionMenuItem>
      {availableVariants.map((variant) => (
        <SessionMenuItem
          key={variant}
          role="menuitemradio"
          checked={currentVariant === variant}
          onSelect={() => onSelect(variant)}
          className={cn(chipClassName(mobile), 'capitalize', chipTone(currentVariant === variant))}
        >
          {variant}
        </SessionMenuItem>
      ))}
    </div>
  )
})
