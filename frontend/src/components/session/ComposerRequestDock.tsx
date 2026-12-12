import { useEffect, useId, useState } from 'react'
import { ChevronDown, ChevronUp, Send } from 'lucide-react'
import type {
  FormAnswer,
  FormInfo,
  PermissionReply,
  PermissionRequest,
} from '@opencode-manager/shared/opencode'
import { getPermissionAlwaysScope, getPermissionPhrase } from '@opencode-manager/shared/notifications'
import { DictationButton } from '@/components/message/DictationButton'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { showToast } from '@/lib/toast'
import { FormPrompt } from './FormPrompt'
import { PermissionRequestDetails } from './PermissionRequestDetails'

interface PermissionDockProps {
  permission: PermissionRequest
  onRespond: (
    permissionID: string,
    sessionID: string,
    response: PermissionReply,
    message?: string,
  ) => Promise<void>
  form?: never
  onReply?: never
  onCancel?: never
  onMinimize?: never
  onAskSideQuestion?: never
}

interface FormDockProps {
  form: FormInfo
  onReply: (formID: string, answer: FormAnswer) => Promise<void>
  onCancel: (formID: string) => Promise<void>
  onMinimize?: () => void
  onAskSideQuestion?: () => void
  suspended?: boolean
  permission?: never
  onRespond?: never
}

type ComposerRequestDockProps = PermissionDockProps | FormDockProps

export function ComposerRequestDock(props: ComposerRequestDockProps) {
  if (props.permission) {
    return <PermissionRequestDock permission={props.permission} onRespond={props.onRespond} />
  }
  return (
    <section data-testid="composer-form-dock" aria-label="Pending form" className="mb-2">
      <FormPrompt
        variant="dock"
        form={props.form}
        onReply={props.onReply}
        onCancel={props.onCancel}
        onMinimize={props.onMinimize}
        onAskSideQuestion={props.onAskSideQuestion}
        suspended={props.suspended}
      />
    </section>
  )
}

function PermissionRequestDock({
  permission,
  onRespond,
}: {
  permission: PermissionRequest
  onRespond: PermissionDockProps['onRespond']
}) {
  const [expanded, setExpanded] = useState(true)
  const [confirmingAlways, setConfirmingAlways] = useState(false)
  const [message, setMessage] = useState('')
  const [pendingReply, setPendingReply] = useState<PermissionReply | null>(null)
  const detailsId = useId()

  useEffect(() => {
    setExpanded(true)
    setConfirmingAlways(false)
    setMessage('')
  }, [permission.id])

  const alwaysScope = getPermissionAlwaysScope(permission)
  const isResponding = pendingReply !== null

  const respond = async (response: PermissionReply, responseMessage?: string) => {
    setPendingReply(response)
    try {
      await onRespond(permission.id, permission.sessionID, response, responseMessage)
    } catch {
      showToast.error('Failed to respond to permission. Please try again.')
    } finally {
      setPendingReply(null)
    }
  }

  return (
    <section
      data-testid="composer-request-dock"
      aria-label="Pending permission"
      className="flex max-h-[68dvh] flex-col gap-2 rounded-xl border border-warning/30 bg-warning/5 p-2.5"
    >
      <div className="flex shrink-0 items-center justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-warning">Permission needed</p>
        {!confirmingAlways && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={detailsId}
            onClick={() => setExpanded((value) => !value)}
            className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-info"
          >
            {expanded ? 'Hide details' : 'Details'}
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        )}
      </div>

      {!confirmingAlways && (
        <div id={detailsId} className="min-h-0 flex-1 overflow-y-auto">
          {expanded ? (
            <PermissionRequestDetails
              permission={permission}
              showAlwaysScope={false}
              showSessionInfo={false}
              compact
            />
          ) : (
            <p className="break-all text-sm text-muted-foreground">
              {`Allow ${getPermissionPhrase(permission.action)}?`}
            </p>
          )}
        </div>
      )}

      {confirmingAlways && alwaysScope ? (
        <div
          role="group"
          aria-label="Confirm always allow"
          className="flex shrink-0 flex-col gap-2 rounded-lg border border-border bg-background/60 p-2"
        >
          <div className="max-h-[38dvh] space-y-1 overflow-y-auto">
            <p className="text-xs text-foreground">{alwaysScope.summary}</p>
            {alwaysScope.patterns.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-4 font-mono text-xs break-all text-foreground">
                {alwaysScope.patterns.map((pattern) => (
                  <li key={pattern}>{pattern}</li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex shrink-0 gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirmingAlways(false)}
              disabled={isResponding}
              className="h-9 flex-1 text-xs font-medium"
            >
              Cancel
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void respond('always')}
              disabled={isResponding}
              className="h-9 flex-1 text-xs font-medium"
            >
              {pendingReply === 'always' ? 'Allowing...' : 'Confirm always'}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex shrink-0 gap-2">
          <Button
            size="sm"
            onClick={() => void respond('once')}
            disabled={isResponding}
            className="h-9 flex-1 text-xs font-medium"
          >
            {pendingReply === 'once' ? 'Allowing...' : 'Allow Once'}
          </Button>
          {alwaysScope && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setConfirmingAlways(true)}
              disabled={isResponding}
              className="h-9 flex-1 text-xs font-medium"
            >
              Always Allow
            </Button>
          )}
        </div>
      )}

      <form
        className="flex shrink-0 items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault()
          void respond('reject', message.trim() || undefined)
        }}
      >
        <Input
          aria-label="Tell it what to do instead"
          placeholder="Tell it what to do instead"
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          disabled={isResponding}
          className="h-9 flex-1 text-sm"
        />
        <DictationButton
          className="h-9 w-9 min-h-0 min-w-0"
          onTranscribed={(text) => setMessage((previous) => previous.trim() ? `${previous.trim()} ${text}` : text)}
        />
        <Button
          type="submit"
          variant="outline"
          size="icon"
          aria-label="Send denial"
          title="Send denial"
          disabled={isResponding}
          className="h-9 w-9 shrink-0"
        >
          <Send className="h-4 w-4" />
        </Button>
      </form>
    </section>
  )
}
