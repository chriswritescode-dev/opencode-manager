import { useCallback } from 'react'
import { DEFAULT_TRANSCRIPT_VERBOSITY, TranscriptVerbositySchema } from '@opencode-manager/shared/schemas'
import { useSettings } from '@/hooks/useSettings'
import { showToast } from '@/lib/toast'

export function useTranscriptVerbosityCycle(): () => void {
  const { preferences, updateSettingsAsync } = useSettings()
  const current = preferences?.transcriptVerbosity ?? DEFAULT_TRANSCRIPT_VERBOSITY

  return useCallback(() => {
    const options = TranscriptVerbositySchema.options
    const next = options[(options.indexOf(current) + 1) % options.length] ?? DEFAULT_TRANSCRIPT_VERBOSITY
    const update = async () => {
      try {
        await updateSettingsAsync({ transcriptVerbosity: next })
        showToast.info(`Transcript verbosity: ${next.charAt(0).toUpperCase()}${next.slice(1)}`)
      } catch {
        showToast.error('Failed to update transcript verbosity')
      }
    }
    void update()
  }, [current, updateSettingsAsync])
}
