import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { useTTS } from './useTTS'
import { extractVisibleSpeechTargets } from '@/lib/visibleSpeech'
import { getTopSurface, useSpeechSurfaceStore } from '@/stores/speechSurfaceStore'
import { showToast } from '@/lib/toast'

export function useSpeakVisibleMessages(
  containerRef: RefObject<HTMLElement | null>,
  bottomInset = 0,
): () => void {
  const {
    speakTargets,
    stop,
    unlock,
    isPlaying,
    isLoading,
    isPaused,
    isEnabled,
    state,
    error,
    activeMessageId,
  } = useTTS()
  const pendingRef = useRef(false)

  useEffect(() => {
    if (!pendingRef.current) return
    if (activeMessageId !== null || state === 'idle') {
      pendingRef.current = false
      return
    }
    if (state === 'error') {
      showToast.error(error ?? 'Text-to-speech failed')
      pendingRef.current = false
    }
  }, [state, error, activeMessageId])

  return useCallback(() => {
    if (!isEnabled) return
    if (isPlaying || isLoading || isPaused) {
      pendingRef.current = false
      stop()
      return
    }
    unlock()
    const topSurface = getTopSurface(useSpeechSurfaceStore.getState().surfaces)
    const targetElement = topSurface?.getElement() ?? containerRef.current
    if (!targetElement) return
    const sourceId = topSurface?.id ?? 'session-main'
    const targets = extractVisibleSpeechTargets(targetElement, {
      mode: topSurface?.mode ?? 'session-messages',
      sourceId,
      scrollContainer: topSurface?.getScrollContainer?.() ?? (topSurface ? null : containerRef.current),
      bottomInset: topSurface ? (topSurface.bottomInset ?? 0) : bottomInset,
    })
    if (targets.length === 0) return
    pendingRef.current = true
    void speakTargets(targets, { sourceId })
  }, [
    isEnabled,
    isPlaying,
    isLoading,
    isPaused,
    stop,
    unlock,
    speakTargets,
    containerRef,
    bottomInset,
  ])
}
