import type { ReactNode } from 'react'
import { ArrowDown } from 'lucide-react'
import type { SessionInboxInfo, SessionMessageInfo } from '@opencode-manager/shared/opencode'
import type { MultiRunTarget } from '@opencode-manager/shared/schemas'
import { BackgroundWorkBar } from './BackgroundWorkBar'
import { QueuedMessagesPill } from './QueuedMessagesPill'
import { ReconnectingBanner } from './ReconnectingBanner'

interface ComposerPillRowsProps {
  sessionID: string
  directory: string
  messages: SessionMessageInfo[]
  isSessionActive: boolean
  pending: SessionInboxInfo[]
  connected: boolean
  showScrollButton: boolean
  onScrollToBottom: () => void
  onChildSessionClick?: (sessionId: string) => void
  multiRunTarget?: MultiRunTarget
  ttsSlot?: ReactNode
}

export function ComposerPillRows({
  sessionID,
  directory,
  messages,
  isSessionActive,
  pending,
  connected,
  showScrollButton,
  onScrollToBottom,
  onChildSessionClick,
  multiRunTarget,
  ttsSlot,
}: ComposerPillRowsProps) {
  return (
    <div data-testid="composer-pill-rows" className="mb-2 flex flex-wrap items-center gap-2 empty:hidden">
      <BackgroundWorkBar
        sessionID={sessionID}
        directory={directory}
        messages={messages}
        isSessionActive={isSessionActive}
        onChildSessionClick={onChildSessionClick}
        variant="pill"
        multiRunTarget={multiRunTarget}
      />
      <QueuedMessagesPill pending={pending} />
      {ttsSlot}
      <ReconnectingBanner key={sessionID} connected={connected} variant="pill" />
      {showScrollButton && (
        <button
          type="button"
          onClick={onScrollToBottom}
          className="flex min-h-11 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent"
        >
          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
          Back to latest
        </button>
      )}
    </div>
  )
}
