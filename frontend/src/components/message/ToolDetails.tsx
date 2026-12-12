import { useMemo, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { BottomSheet, BottomSheetContent, BottomSheetHeader } from '@/components/ui/bottom-sheet'
import { useMobile } from '@/hooks/useMobile'
import { clampDisplayText, tailLines } from '@/lib/clampDisplayText'
import { cn } from '@/lib/utils'
import { TRANSCRIPT_DETAIL_CLASS } from './transcriptStyles'

const SHELL_PREVIEW_LINES = 10
const MOBILE_SHELL_PREVIEW_LINES = 4

export function useToolDetailsState(defaultOpen: boolean): [boolean, (open: boolean) => void] {
  const isMobile = useMobile()
  const [userOpen, setUserOpen] = useState<boolean | null>(null)
  return [userOpen ?? (defaultOpen && !isMobile), setUserOpen]
}

export function ToolDetails({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  children: ReactNode
}) {
  const isMobile = useMobile()

  if (isMobile) {
    return (
      <BottomSheet
        isOpen={open}
        onClose={() => onOpenChange(false)}
        heightClass="h-[90dvh]"
        ariaLabel="Tool details"
      >
        <BottomSheetHeader className="flex items-center gap-2 py-2.5">
          <h2 className="min-w-0 flex-1 truncate font-mono text-sm font-semibold text-foreground">{title}</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={() => onOpenChange(false)}
            className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </BottomSheetHeader>
        <BottomSheetContent className="space-y-3 p-4">{children}</BottomSheetContent>
      </BottomSheet>
    )
  }

  return open ? <div className={cn(TRANSCRIPT_DETAIL_CLASS, 'space-y-2')}>{children}</div> : null
}

export function ShellPreview({
  command,
  output,
  onClick,
  status,
}: {
  command: string
  output: string
  onClick: () => void
  status?: ReactNode
}) {
  const isMobile = useMobile()
  const lineLimit = isMobile ? MOBILE_SHELL_PREVIEW_LINES : SHELL_PREVIEW_LINES
  const tail = useMemo(() => {
    const result = tailLines(output, lineLimit)
    return { ...result, text: clampDisplayText(result.text) }
  }, [output, lineLimit])

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Show shell details"
      className="my-1 block w-full bg-muted px-3 py-2 text-left font-mono text-xs text-foreground hover:bg-accent transition-colors md:px-4 md:py-3"
    >
      <div className="flex items-start gap-2">
        <div className="line-clamp-1 min-w-0 flex-1 break-all md:line-clamp-2">
          <span className="text-success">$</span> {command}
        </div>
        {status}
      </div>
      {tail.text && (
        <div className="mt-1.5 md:mt-2">
          {tail.hiddenCount > 0 && (
            <div className="text-muted-foreground">({tail.hiddenCount} earlier lines)</div>
          )}
          <div className="whitespace-pre-wrap break-all text-muted-foreground">{tail.text}</div>
        </div>
      )}
    </button>
  )
}
