import { useContext } from 'react'
import { Volume2, VolumeX } from 'lucide-react'
import { TTSContext, type SpeechSurfaceMode } from '@/contexts/tts-context'
import { extractVisibleSpeechTargets } from '@/lib/visibleSpeech'
import { showToast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { isSurfaceControlVisible, useSpeechSurfaceStore } from '@/stores/speechSurfaceStore'

export interface SpeechToggleButtonProps {
  surfaceId: string
  getContainer: () => HTMLElement | null
  getScrollContainer?: () => HTMLElement | null
  mode?: SpeechSurfaceMode
  bottomInset?: number
  requireSession?: boolean
  className?: string
  iconClassName?: string
}

function hasActiveMessageInContainer(
  container: HTMLElement | null,
  activeMessageId: string | null,
  activeSourceId: string | null,
): boolean {
  if (!container) return false
  if (activeMessageId === null && activeSourceId === null) return false
  const nodes = Array.from(container.querySelectorAll<HTMLElement>('[data-message-id]'))
  return nodes.some((node) => {
    const messageId = node.dataset.messageId
    return messageId !== undefined && (messageId === activeMessageId || messageId === activeSourceId)
  })
}

export function SpeechToggleButton({
  surfaceId,
  getContainer,
  getScrollContainer,
  mode,
  bottomInset,
  requireSession,
  className,
  iconClassName,
}: SpeechToggleButtonProps) {
  const tts = useContext(TTSContext)
  const inSessionCount = useSpeechSurfaceStore((state) => state.inSessionCount)
  const surfaces = useSpeechSurfaceStore((state) => state.surfaces)

  if (!tts || !tts.isEnabled) return null
  if ((requireSession ?? true) && inSessionCount === 0) return null
  if (surfaces.length > 0 && !isSurfaceControlVisible(surfaces, surfaceId)) return null

  const isAnyPlaybackActive = tts.isPlaying || tts.isLoading || tts.isPaused
  const isReadingThisSurface =
    isAnyPlaybackActive &&
    (tts.activeSourceId === surfaceId ||
      (mode === 'session-messages' &&
        (tts.activeMessageId !== null ||
          tts.activeSourceId === null ||
          hasActiveMessageInContainer(getContainer(), tts.activeMessageId, tts.activeSourceId))))

  const handleClick = () => {
    if (isReadingThisSurface) {
      tts.stop()
      return
    }

    tts.unlock()
    const container = getContainer()
    if (!container) return

    const targets = extractVisibleSpeechTargets(container, {
      mode: mode ?? 'overlay',
      sourceId: surfaceId,
      scrollContainer: getScrollContainer?.() ?? null,
      bottomInset,
    })

    if (targets.length === 0) {
      showToast.info('Nothing readable on screen', {
        id: 'tts-nothing-readable',
        duration: 1800,
      })
      return
    }

    void tts.speakTargets(targets, { sourceId: surfaceId })
  }

  const label = isReadingThisSurface ? 'Stop reading' : 'Read aloud'
  const Icon = isReadingThisSurface ? VolumeX : Volume2

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={label}
      title={label}
      aria-pressed={isReadingThisSurface}
      data-testid="speech-toggle-button"
      data-tts-chrome="true"
      className={cn(
        'inline-flex items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        isReadingThisSurface
          ? 'text-highlight bg-highlight/15 hover:bg-highlight/25'
          : 'text-muted-foreground hover:bg-accent hover:text-foreground',
        className,
      )}
    >
      <Icon className={cn('h-4 w-4', iconClassName)} aria-hidden="true" />
    </button>
  )
}
