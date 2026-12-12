import type { ComponentType, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import type { PermissionRequest } from '@opencode-manager/shared/opencode'
import {
  getPermissionAlwaysScope,
  getPermissionDetail,
  getPermissionLabel,
  getPermissionPhrase,
} from '@opencode-manager/shared/notifications'

type PhraseComponent = ComponentType<{ className?: string; children: ReactNode }>

export interface PermissionRequestDetailsProps {
  permission: PermissionRequest
  isFromDifferentSession?: boolean
  sessionTitle?: string
  repoDirectory?: string | null
  onOpenSession?: () => void
  phraseComponent?: PhraseComponent
  children?: ReactNode
  showAlwaysScope?: boolean
  showSessionInfo?: boolean
  compact?: boolean
}

export function PermissionRequestDetails({
  permission,
  isFromDifferentSession,
  sessionTitle,
  repoDirectory,
  onOpenSession,
  phraseComponent,
  children,
  showAlwaysScope = true,
  showSessionInfo = true,
  compact = false,
}: PermissionRequestDetailsProps) {
  const Phrase = phraseComponent ?? 'p'
  const typeLabel = getPermissionLabel(permission.action)
  const details = getPermissionDetail(permission)
  const alwaysScope = getPermissionAlwaysScope(permission)
  const displaySessionName = sessionTitle || `Session ${permission.sessionID.slice(0, 8)}...`

  return (
    <div className={compact ? 'space-y-1.5 overflow-hidden' : 'space-y-3 overflow-hidden'}>
      {compact ? (
        <div className="flex items-baseline justify-between gap-2">
          <Phrase className="break-all text-sm text-muted-foreground">
            {`Allow ${getPermissionPhrase(permission.action)}?`}
          </Phrase>
          <span className="shrink-0 text-xs font-medium text-muted-foreground uppercase tracking-wide">
            {typeLabel}
          </span>
        </div>
      ) : (
        <>
          <Phrase className="break-all text-sm text-muted-foreground">
            {`Allow ${getPermissionPhrase(permission.action)}?`}
          </Phrase>
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
              {typeLabel}
            </span>
          </div>
        </>
      )}

      {permission.message && (
        <p className="text-xs sm:text-sm break-words">{permission.message}</p>
      )}

      {details.primary && (
        <div className="space-y-1">
          {details.label && (
            <span className="block text-xs font-medium text-muted-foreground">{details.label}</span>
          )}
          <div
            className={`bg-muted/50 border rounded-md overflow-y-auto overflow-x-hidden ${
              compact ? 'max-h-[44dvh] min-h-[4.5rem] p-2' : 'p-2 sm:p-3 max-h-32'
            }`}
          >
            <pre className="text-xs sm:text-sm font-mono whitespace-pre-wrap break-all w-full">
              {details.primary}
            </pre>
          </div>
        </div>
      )}

      {details.secondary && (
        <div
          className={`bg-muted/30 border rounded-md overflow-y-auto overflow-x-hidden ${
            compact ? 'max-h-32 p-2' : 'p-2 sm:p-3 max-h-24'
          }`}
        >
          <pre className="text-xs font-mono whitespace-pre-wrap break-all w-full text-muted-foreground">
            {details.secondary}
          </pre>
        </div>
      )}

      {showSessionInfo && (
        <div className="text-xs text-muted-foreground space-y-1">
          {repoDirectory && (
            <div className="truncate" title={repoDirectory}>
              Repo: <span className="font-medium">{repoDirectory.split('/').pop() ?? repoDirectory}</span>
            </div>
          )}
          <div className="flex items-center gap-2">
            {isFromDifferentSession ? (
              <div className="bg-warning/10 text-warning border border-warning/20 rounded-md px-2 py-1.5 truncate min-w-0 flex-1">
                From another session: <span className="font-medium">{displaySessionName}</span>
              </div>
            ) : (
              <div className="truncate min-w-0 flex-1">
                Session: <span className="font-medium">{displaySessionName}</span>
              </div>
            )}
            {onOpenSession && (
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={onOpenSession}
                className="h-auto shrink-0 p-0 text-xs"
              >
                Open session
              </Button>
            )}
          </div>
        </div>
      )}

      {children}

      {showAlwaysScope && alwaysScope && (
        <div className="rounded-md border bg-muted/30 px-2 py-1.5 text-xs text-muted-foreground space-y-1">
          <p>{alwaysScope.summary}</p>
          {alwaysScope.patterns.length > 0 && (
            <ul className="list-disc pl-4 space-y-0.5 font-mono break-all">
              {alwaysScope.patterns.map((pattern) => (
                <li key={pattern}>{pattern}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
