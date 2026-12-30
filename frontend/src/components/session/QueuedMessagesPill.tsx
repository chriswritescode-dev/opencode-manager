import { useMemo, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import type { SessionInboxInfo, SessionInboxUser } from '@opencode-manager/shared/opencode'
import { useCancelInboxItem, useSteerInboxItem } from '@/hooks/useOpenCode'
import { cn } from '@/lib/utils'

function QueuedPillItem({
  item,
  sessionID,
  isSessionActive,
}: {
  item: SessionInboxUser
  sessionID: string
  isSessionActive: boolean
}) {
  const steerInboxItem = useSteerInboxItem()
  const cancelInboxItem = useCancelInboxItem()
  const isPending = steerInboxItem.isPending || cancelInboxItem.isPending

  return (
    <li className="flex items-start gap-2 border-b border-border px-3 py-2 text-xs text-muted-foreground last:border-b-0">
      <p className="min-w-0 flex-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{item.payload.text}</p>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          disabled={isPending}
          onClick={() => steerInboxItem.mutate({ sessionID, inboxID: item.id })}
          className="rounded border border-border px-1.5 py-0.5 text-xs text-foreground transition-colors hover:bg-accent disabled:opacity-50"
        >
          {isSessionActive ? 'Steer' : 'Send'}
        </button>
        <button
          type="button"
          disabled={isPending}
          onClick={() => cancelInboxItem.mutate({ sessionID, inboxID: item.id })}
          className="rounded border border-border px-1.5 py-0.5 text-xs text-foreground transition-colors hover:bg-accent disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    </li>
  )
}

export function QueuedMessagesPill({
  pending,
  sessionID,
  isSessionActive,
}: {
  pending: SessionInboxInfo[]
  sessionID: string
  isSessionActive: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const queued = useMemo(
    () => pending.filter((item): item is SessionInboxUser => item.type === 'user' && item.delivery === 'queue'),
    [pending],
  )

  if (queued.length === 0) return null

  return (
    <div className={cn('flex max-w-full min-w-0 flex-col-reverse items-start gap-2', expanded && 'w-full')}>
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        className="flex min-h-9 w-fit items-center gap-1.5 rounded-full border border-border bg-card/95 px-3 text-xs text-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-accent"
      >
        <span>{queued.length} queued</span>
        {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
      </button>
      {expanded && (
        <ul className="max-h-48 w-full min-w-0 overflow-y-auto overflow-x-hidden rounded-xl border border-border bg-card/95 shadow-md backdrop-blur-sm">
          {queued.map((item) => (
            <QueuedPillItem
              key={item.id}
              item={item}
              sessionID={sessionID}
              isSessionActive={isSessionActive}
            />
          ))}
        </ul>
      )}
    </div>
  )
}
