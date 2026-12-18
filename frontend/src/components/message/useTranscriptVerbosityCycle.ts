import { useCallback, useEffect, useRef } from 'react'
import { DEFAULT_TRANSCRIPT_VERBOSITY, TranscriptVerbositySchema } from '@opencode-manager/shared/schemas'
import { useSettings } from '@/hooks/useSettings'
import { showToast } from '@/lib/toast'

export function useTranscriptVerbosityCycle(): () => void {
  const { preferences, updateSettingsAsync } = useSettings()
  const current = preferences?.transcriptVerbosity ?? DEFAULT_TRANSCRIPT_VERBOSITY
  const levelRef = useRef(current)
  const cycleTokenRef = useRef(0)

  useEffect(() => {
    levelRef.current = current
  }, [current])

  return useCallback(() => {
    const options = TranscriptVerbositySchema.options
    const previous = levelRef.current
    const next = options[(options.indexOf(previous) + 1) % options.length] ?? DEFAULT_TRANSCRIPT_VERBOSITY
    const token = ++cycleTokenRef.current
    levelRef.current = next
    const update = async () => {
      try {
        await updateSettingsAsync({ transcriptVerbosity: next })
        showToast.info(`Transcript verbosity: ${next.charAt(0).toUpperCase()}${next.slice(1)}`)
      } catch {
        if (cycleTokenRef.current === token) {
          levelRef.current = previous
        }
        showToast.error('Failed to update transcript verbosity')
      }
    }
    void update()
  }, [updateSettingsAsync])
}
