import { ArrowUp, Square, X } from 'lucide-react'

interface DictationScopeBarProps {
  onCancel: () => void
  onStop: () => void
  onSend: () => void
}

const bars = [
  { height: 'h-2', delay: '' },
  { height: 'h-4', delay: '[animation-delay:120ms]' },
  { height: 'h-3', delay: '[animation-delay:240ms]' },
  { height: 'h-4', delay: '[animation-delay:360ms]' },
  { height: 'h-2', delay: '[animation-delay:480ms]' },
]

export function DictationScopeBar({ onCancel, onStop, onSend }: DictationScopeBarProps) {
  return (
    <div className="flex min-h-11 items-center gap-2" data-testid="dictation-scope-bar">
      <button
        type="button"
        aria-label="Cancel dictation"
        title="Cancel dictation"
        onClick={onCancel}
        className="flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-border bg-muted text-muted-foreground active:bg-muted-foreground/20"
      >
        <X className="h-5 w-5" />
      </button>
      <span role="status" aria-label="Recording" className="flex flex-1 items-center justify-center gap-1">
        {bars.map((bar) => (
          <span
            key={bar.delay}
            aria-hidden="true"
            className={`w-1 rounded-full bg-info animate-pulse ${bar.height} ${bar.delay}`}
          />
        ))}
      </span>
      <button
        type="button"
        aria-label="Stop dictation and insert text"
        title="Stop and insert"
        onClick={onStop}
        className="flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-border bg-muted text-foreground active:bg-muted-foreground/20"
      >
        <Square className="h-4 w-4" />
      </button>
      <button
        type="button"
        aria-label="Send dictation"
        title="Send dictation"
        onClick={onSend}
        className="flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-border bg-primary text-primary-foreground active:bg-primary/90"
      >
        <ArrowUp className="h-5 w-5" />
      </button>
    </div>
  )
}
