import { useState } from 'react'
import { X } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { countPastedLines } from './pastedText'

interface PastedTextCardsProps {
  pastedTexts: string[]
  onRemove: (index: number) => void
}

function firstLine(text: string): string {
  return text.split('\n')[0]?.trim() || 'Pasted text'
}

export function PastedTextCards({ pastedTexts, onRemove }: PastedTextCardsProps) {
  const [viewIndex, setViewIndex] = useState<number | null>(null)
  if (pastedTexts.length === 0) return null
  const viewedText = viewIndex === null ? null : pastedTexts[viewIndex] ?? null

  return (
    <div className="mb-2 flex flex-wrap gap-2">
      {pastedTexts.map((text, index) => {
        const lineCount = countPastedLines(text)
        return (
          <div
            key={index}
            className="flex items-center gap-1 rounded-md border border-border bg-muted/80 px-2 py-1 text-xs text-muted-foreground"
          >
            <button
              type="button"
              aria-label={`View pasted text ${index + 1}`}
              onClick={() => setViewIndex(index)}
              className="flex min-h-11 min-w-0 flex-col items-start justify-center text-left"
            >
              <span className="block max-w-[140px] truncate text-foreground">{firstLine(text)}</span>
              <span>{lineCount} {lineCount === 1 ? 'line' : 'lines'}</span>
            </button>
            <button
              type="button"
              aria-label={`Remove pasted text ${index + 1}`}
              onClick={() => onRemove(index)}
              className="flex min-h-11 min-w-11 items-center justify-center rounded text-muted-foreground hover:bg-muted-foreground/20 hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )
      })}
      <Dialog
        open={viewedText !== null}
        onOpenChange={(open) => {
          if (!open) setViewIndex(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Pasted text</DialogTitle>
          </DialogHeader>
          <pre className="max-h-[60dvh] overflow-auto whitespace-pre-wrap break-words text-sm text-foreground">
            {viewedText}
          </pre>
        </DialogContent>
      </Dialog>
    </div>
  )
}
