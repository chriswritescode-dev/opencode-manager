import { X } from 'lucide-react'
import { BottomSheet } from '@/components/ui/bottom-sheet'
import { Button } from '@/components/ui/button'
import { SessionUsageContent } from './SessionUsageContent'

export interface SessionUsageSheetProps {
  open: boolean
  onClose: () => void
  sessionId: string
}

export function SessionUsageSheet({ open, onClose, sessionId }: SessionUsageSheetProps) {
  return (
    <BottomSheet isOpen={open} onClose={onClose} heightClass="h-[90dvh]" ariaLabel="Session usage">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-lg font-semibold text-foreground">Session usage</h2>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Close"
          className="size-11 rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={onClose}
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </Button>
      </div>
      <SessionUsageContent sessionId={sessionId} />
    </BottomSheet>
  )
}
