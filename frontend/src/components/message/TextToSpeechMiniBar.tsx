import { useContext } from 'react'
import { Pause, Play, Square } from 'lucide-react'
import { TTSContext } from '@/contexts/tts-context'

export function TextToSpeechMiniBar() {
  const tts = useContext(TTSContext)

  if (!tts) return null

  const { currentText, isPlaying, isLoading, isPaused, pause, resume, stop } = tts

  if (!isPlaying && !isLoading && !isPaused) return null

  return (
    <div
      data-testid="tts-mini-bar"
      className="flex min-h-11 min-w-0 max-w-full items-center gap-1 rounded-full border border-border bg-card py-0 pl-3 pr-1"
    >
      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
        {currentText ?? 'Reading reply aloud'}
      </span>
      <button
        type="button"
        onClick={isPaused ? resume : pause}
        aria-label={isPaused ? 'Resume reading' : 'Pause reading'}
        className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        {isPaused ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}
      </button>
      <button
        type="button"
        onClick={stop}
        aria-label="Stop reading"
        className="flex min-h-11 min-w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Square className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  )
}
