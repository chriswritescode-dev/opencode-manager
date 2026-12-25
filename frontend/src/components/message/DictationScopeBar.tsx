import { ArrowUp, Loader2, Mic, Square, X } from 'lucide-react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { cn } from '@/lib/utils'

interface DictationScopeBarProps {
  onCancel: () => void
  onStop: () => void
  onSend: () => void
}

export interface DictationMicButtonProps {
  isProcessing: boolean
  isListening?: boolean
  disabled?: boolean
  className?: string
  iconClassName?: string
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onPointerCancel: () => void
  onLostPointerCapture?: () => void
}

export function DictationMicButton({
  isProcessing,
  isListening,
  disabled,
  className,
  iconClassName,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onLostPointerCapture,
}: DictationMicButtonProps) {
  return (
    <button
      type="button"
      aria-label="Start dictation"
      title="Hold to send, tap to lock"
      aria-busy={isProcessing}
      aria-pressed={isListening ? true : undefined}
      disabled={disabled || isProcessing}
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onLostPointerCapture}
      className={cn(
        'flex min-h-11 min-w-11 shrink-0 touch-none select-none items-center justify-center rounded-lg border border-border bg-muted px-0 text-muted-foreground transition-all duration-150 active:scale-95 active:bg-muted-foreground/30 disabled:opacity-60',
        className,
        isListening && !isProcessing && 'border-destructive/50 bg-destructive/15 text-destructive animate-pulse',
      )}
    >
      {isProcessing
        ? <Loader2 className={cn('h-6 w-6 animate-spin', iconClassName)} />
        : <Mic className={cn('h-6 w-6', iconClassName)} />}
    </button>
  )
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
