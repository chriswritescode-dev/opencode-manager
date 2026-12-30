import { useContext, useEffect } from 'react'
import { Loader2, Pause, Play, RotateCcw, SkipBack, SkipForward, X } from 'lucide-react'
import { TTSContext } from '@/contexts/tts-context'
import { isTextEntryElement } from '@/lib/domTargets'
import { cn } from '@/lib/utils'
import { hasModalSurface, useSpeechSurfaceStore } from '@/stores/speechSurfaceStore'

export interface TextToSpeechMiniBarProps {
  variant?: 'inline' | 'overlay'
  className?: string
}

const MOBILE_BUTTON_CLASS =
  'flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40'

const DESKTOP_BUTTON_CLASS =
  'flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40'

export function TextToSpeechMiniBar({ variant = 'inline', className }: TextToSpeechMiniBarProps) {
  const tts = useContext(TTSContext)
  const isVisible =
    tts !== null &&
    (tts.isPlaying ||
      tts.isLoading ||
      tts.isPaused ||
      (tts.state === 'error' && tts.totalSentences > 0))

  const canPrevious = tts?.canPrevious ?? false
  const canNext = tts?.canNext ?? false
  const previousSentence = tts?.previousSentence
  const nextSentence = tts?.nextSentence

  useEffect(() => {
    if (!isVisible || !previousSentence || !nextSentence) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      if (
        event.target instanceof Element &&
        (isTextEntryElement(event.target) || event.target.closest('[data-terminal-id]') !== null)
      ) {
        return
      }
      if (event.key === 'ArrowLeft' && canPrevious) {
        event.preventDefault()
        previousSentence()
      } else if (event.key === 'ArrowRight' && canNext) {
        event.preventDefault()
        nextSentence()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isVisible, canPrevious, canNext, previousSentence, nextSentence])

  if (!isVisible || !tts) return null

  const {
    state,
    error,
    currentText,
    sentenceIndex,
    totalSentences,
    isLoading,
    isPaused,
    pause,
    resume,
    retry,
    stop,
  } = tts

  const progress =
    totalSentences > 0 ? Math.min(1, Math.max(0, (sentenceIndex + 1) / totalSentences)) : 0

  let compactStatus: string
  if (state === 'error') {
    compactStatus = 'Retry'
  } else if (isLoading) {
    compactStatus =
      totalSentences > 1
        ? `Loading ${sentenceIndex + 1}/${totalSentences}…`
        : 'Loading…'
  } else if (totalSentences > 1) {
    compactStatus = `${sentenceIndex + 1}/${totalSentences}`
  } else {
    compactStatus = currentText ?? 'Reading aloud'
  }

  const renderPrimaryButton = (buttonClass: string) => {
    if (state === 'error') {
      return (
        <button type="button" onClick={retry} aria-label="Retry reading" className={buttonClass}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
        </button>
      )
    }
    if (isLoading) {
      return (
        <button type="button" aria-label="Loading speech" disabled className={buttonClass}>
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        </button>
      )
    }
    if (isPaused) {
      return (
        <button type="button" onClick={resume} aria-label="Resume reading" className={buttonClass}>
          <Play className="h-4 w-4" aria-hidden="true" />
        </button>
      )
    }
    return (
      <button type="button" onClick={pause} aria-label="Pause reading" className={buttonClass}>
        <Pause className="h-4 w-4" aria-hidden="true" />
      </button>
    )
  }

  const renderTransport = (buttonClass: string) => (
    <>
      <button
        type="button"
        onClick={previousSentence}
        aria-label="Previous sentence"
        disabled={!canPrevious}
        className={buttonClass}
      >
        <SkipBack className="h-4 w-4" aria-hidden="true" />
      </button>
      {renderPrimaryButton(buttonClass)}
      <button
        type="button"
        onClick={nextSentence}
        aria-label="Next sentence"
        disabled={!canNext}
        className={buttonClass}
      >
        <SkipForward className="h-4 w-4" aria-hidden="true" />
      </button>
    </>
  )

  const loadingPulse = isLoading && totalSentences <= 1

  return (
    <div
      data-testid="tts-mini-bar"
      data-tts-chrome="true"
      className={cn(
        variant === 'overlay'
          ? 'fixed inset-x-0 bottom-0 z-[80] pointer-events-auto border-t border-border bg-card/95 backdrop-blur-md pb-safe shadow-lg'
          : 'w-full overflow-hidden border-t border-border bg-card/95 backdrop-blur-sm md:rounded-t-lg md:border md:border-b-0',
        className,
      )}
    >
      <div
        role="progressbar"
        aria-label="Reading progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
        className="h-0.5 w-full overflow-hidden bg-border/60"
      >
        {loadingPulse ? (
          <div className="h-full w-1/3 animate-pulse bg-highlight" />
        ) : (
          <div
            className="h-full bg-highlight transition-[width] duration-200"
            style={{ width: `${progress * 100}%` }}
          />
        )}
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1 px-2 py-1 md:hidden">
        <span className="min-w-0 truncate pl-1 text-xs text-muted-foreground">{compactStatus}</span>
        <div className="flex items-center gap-1">{renderTransport(MOBILE_BUTTON_CLASS)}</div>
        <div className="flex justify-end">
          <button type="button" onClick={stop} aria-label="Stop reading" className={MOBILE_BUTTON_CLASS}>
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="hidden items-center gap-1.5 px-3 py-1 md:flex">
        {renderTransport(DESKTOP_BUTTON_CLASS)}
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {currentText ?? 'Reading aloud'}
        </span>
        {state === 'error' ? (
          <span className="max-w-[40%] shrink-0 truncate text-xs text-destructive">
            {error ?? 'Retry'}
          </span>
        ) : totalSentences > 1 ? (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {sentenceIndex + 1}/{totalSentences}
          </span>
        ) : null}
        <button type="button" onClick={stop} aria-label="Stop reading" className={DESKTOP_BUTTON_CLASS}>
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

export function GlobalSpeechPlayerBar() {
  const surfaces = useSpeechSurfaceStore((state) => state.surfaces)
  const inSessionCount = useSpeechSurfaceStore((state) => state.inSessionCount)

  if (!hasModalSurface(surfaces) && inSessionCount > 0) return null

  return <TextToSpeechMiniBar variant="overlay" />
}
