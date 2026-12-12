import { useContext } from 'react'
import { QueryClientContext } from '@tanstack/react-query'
import { Switch } from '@/components/ui/switch'
import { TTSContext } from '@/contexts/tts-context'
import { useSettings } from '@/hooks/useSettings'
import { useTTS } from '@/hooks/useTTS'

function SessionSheetTogglesContent() {
  const { isEnabled } = useTTS()
  const { preferences, updateSettings } = useSettings()
  const tts = preferences?.tts

  if (!isEnabled || !tts) return null

  const autoPlay = tts.autoPlay ?? false

  return (
    <div className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 py-2">
      <span className="text-sm text-foreground">Auto-read replies</span>
      <Switch
        aria-label="Auto-read replies"
        checked={autoPlay}
        onCheckedChange={(checked) => updateSettings({ tts: { ...tts, autoPlay: checked } })}
      />
    </div>
  )
}

export function SessionSheetToggles() {
  const queryClient = useContext(QueryClientContext)
  const tts = useContext(TTSContext)

  if (!queryClient || !tts) return null

  return <SessionSheetTogglesContent />
}
