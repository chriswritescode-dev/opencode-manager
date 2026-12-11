import { cn } from '@/lib/utils'
import { useMobileDrawer } from '@/hooks/useMobileDrawer'

interface DrawerTriggerButtonProps {
  className?: string
}

export function DrawerTriggerButton({ className }: DrawerTriggerButtonProps) {
  const { openDrawer } = useMobileDrawer()

  return (
    <button
      type="button"
      onClick={openDrawer}
      aria-label="Open sessions"
      className={cn(
        'flex h-11 w-11 items-center justify-center rounded-full text-foreground transition-colors hover:bg-accent',
        className,
      )}
    >
      <span aria-hidden="true" className="flex w-5 flex-col gap-1">
        <span className="h-0.5 w-5 rounded-full bg-current" />
        <span className="h-0.5 w-5 rounded-full bg-current" />
      </span>
    </button>
  )
}
