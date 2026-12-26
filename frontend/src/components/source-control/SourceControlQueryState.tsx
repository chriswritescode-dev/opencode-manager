import { AlertCircle, Loader2 } from 'lucide-react'

interface SourceControlQueryStateProps {
  isLoading: boolean
  error?: Error | null
  errorTitle: string
}

export function SourceControlQueryState({ isLoading, error, errorTitle }: SourceControlQueryStateProps) {
  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (!error) return null

  return (
    <div className="text-center py-12 text-muted-foreground">
      <AlertCircle className="w-8 h-8 mx-auto mb-2 opacity-50" />
      <p className="text-sm">{errorTitle}</p>
      <p className="text-xs mt-1">{error.message}</p>
    </div>
  )
}
