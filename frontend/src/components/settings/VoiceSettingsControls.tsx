import { CheckCircle2, Loader2 } from 'lucide-react'

type VoiceSettingsHeaderProps = {
  title: string
  saveStatus: 'idle' | 'saving' | 'saved' | 'error'
  isDirty: boolean
  isValid: boolean
}

export function VoiceSettingsHeader({ title, saveStatus, isDirty, isValid }: VoiceSettingsHeaderProps) {
  return (
    <div className="flex items-center justify-between mb-6">
      <h2 className="text-lg font-semibold text-foreground">{title}</h2>
      <div className="flex items-center gap-2 text-sm">
        {saveStatus === 'saving' && (
          <>
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            <span className="text-muted-foreground">Saving...</span>
          </>
        )}
        {saveStatus === 'saved' && (
          <>
            <CheckCircle2 className="h-4 w-4 text-success" />
            <span className="text-success">Saved</span>
          </>
        )}
        {saveStatus === 'idle' && isDirty && isValid && (
          <span className="text-warning">Unsaved changes</span>
        )}
        {saveStatus === 'idle' && !isDirty && (
          <span className="text-muted-foreground">All changes saved</span>
        )}
      </div>
    </div>
  )
}
