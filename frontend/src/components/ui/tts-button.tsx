import { Loader2, Pause, Play, Volume2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useTTS } from '@/hooks/useTTS'

interface TTSButtonProps {
  messageId: string
  content: string
  className?: string
}

export function TTSButton({ messageId, content, className }: TTSButtonProps) {
  const { speakMessage, pause, resume, isEnabled, isPlaying, isLoading, isPaused, activeMessageId } = useTTS()

  if (!isEnabled || !content.trim()) {
    return null
  }

  const isThisMessage = activeMessageId === messageId
  const isThisLoading = isThisMessage && isLoading
  const isThisPlaying = isThisMessage && isPlaying
  const isThisPaused = isThisPlaying && isPaused
  const label = isThisPaused ? 'Resume reading' : isThisPlaying ? 'Pause reading' : 'Read aloud'

  const handleClick = () => {
    if (isThisPaused) {
      resume()
    } else if (isThisPlaying) {
      pause()
    } else if (!isThisLoading) {
      speakMessage(messageId, content)
    }
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      className={cn('p-1.5 rounded', isThisPlaying ? 'bg-accent text-foreground' : 'bg-card hover:bg-card-hover text-muted-foreground hover:text-foreground', className)}
      title={label}
      aria-label={label}
      disabled={isLoading && !isThisPlaying}
    >
      {isThisLoading ? (
        <Loader2 className="w-4 h-4 animate-spin" />
      ) : isThisPaused ? (
        <Play className="w-4 h-4" />
      ) : isThisPlaying ? (
        <Pause className="w-4 h-4" />
      ) : (
        <Volume2 className="w-4 h-4" />
      )}
    </button>
  )
}
