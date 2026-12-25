import { Loader2, Mic, Square } from 'lucide-react'
import { useMobile } from '@/hooks/useMobile'
import { useSttAvailability } from '@/hooks/useSTT'
import { cn } from '@/lib/utils'
import { useDictation } from './useDictation'

interface DictationButtonProps {
  onTranscribed: (text: string) => void
  className?: string
  allowDesktop?: boolean
  disabled?: boolean
}

export function DictationButton(props: DictationButtonProps) {
  const isMobile = useMobile()
  const availability = useSttAvailability()
  if (!(props.allowDesktop || isMobile) || !availability.isEnabled || !availability.isSupported) return null
  return <DictationControl {...props} />
}

function DictationControl({ onTranscribed, className, disabled }: DictationButtonProps) {
  const { isRecording, isStarting, isProcessing, start, finish } = useDictation()
  const active = isRecording || isStarting
  const isDisabled = disabled || isProcessing

  const toggle = () => {
    if (isDisabled) return
    if (!active) {
      void start()
      return
    }
    void finish().then((text) => {
      if (text) onTranscribed(text)
    })
  }

  return (
    <button
      type="button"
      aria-label={active ? 'Insert dictation into field' : 'Dictate into field'}
      aria-pressed={active}
      aria-busy={isProcessing}
      title={isProcessing ? 'Transcribing…' : active ? 'Stop and insert' : 'Dictate'}
      disabled={isDisabled}
      onClick={toggle}
      className={cn(
        'flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-muted-foreground active:bg-muted-foreground/20 disabled:opacity-50',
        active && 'border-destructive/40 bg-destructive/10 text-destructive',
        className,
      )}
    >
      {isProcessing
        ? <Loader2 className="h-4 w-4 animate-spin" />
        : active
          ? <Square className="h-4 w-4" />
          : <Mic className="h-5 w-5" />}
    </button>
  )
}
