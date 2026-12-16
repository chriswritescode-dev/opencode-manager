import { useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

interface CollapsiblePartProps {
  icon: ReactNode
  title: string
  defaultOpen?: boolean
  children: ReactNode
  className?: string
}

export function CollapsiblePart({ icon, title, defaultOpen = false, children, className }: CollapsiblePartProps) {
  const [open, setOpen] = useState(defaultOpen)

  return (
    <div className={cn('my-1', className)}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-1.5 py-0.5 text-left text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronRight className={cn('h-3.5 w-3.5 shrink-0 transition-transform', open && 'rotate-90')} />
        <span className="shrink-0">{icon}</span>
        <span className="truncate font-medium">{title}</span>
      </button>
      {open && <div className={cn('ml-1.5 mt-1 border-l border-border pl-3', 'text-sm text-muted-foreground')}>{children}</div>}
    </div>
  )
}