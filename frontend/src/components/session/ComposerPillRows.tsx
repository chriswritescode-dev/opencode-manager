import type { ReactNode } from 'react'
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
  onChildSessionClick,
  multiRunTarget,
  ttsSlot,
}: ComposerPillRowsProps) {
  return (
    <div data-testid="composer-pill-rows" className="pointer-events-none flex w-full min-w-0 flex-wrap items-end gap-2 empty:hidden [&>*]:pointer-events-auto">
      <BackgroundWorkBar
        sessionID={sessionID}
        directory={directory}
        messages={messages}
        isSessionActive={isSessionActive}
        onChildSessionClick={onChildSessionClick}
        variant="pill"
        multiRunTarget={multiRunTarget}
      />
      <QueuedMessagesPill pending={pending} sessionID={sessionID} isSessionActive={isSessionActive} />
      {ttsSlot}
      <ReconnectingBanner key={sessionID} connected={connected} variant="pill" />
    </div>
  )
}
