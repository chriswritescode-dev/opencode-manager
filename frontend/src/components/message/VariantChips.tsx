import { memo } from 'react'
import { cn } from '@/lib/utils'
import { SessionMenuItem } from './AgentPickerList'

const chipClassName = (mobile: boolean) =>
  cn(
    'inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full border text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
    mobile ? 'h-8 px-3' : 'h-7 px-2.5',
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
    <div
      role="group"
      aria-label="Model variant"
      className="flex flex-nowrap items-center gap-1.5 overflow-x-auto px-2.5 touch-pan-x [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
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
