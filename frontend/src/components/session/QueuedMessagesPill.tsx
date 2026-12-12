import { useMemo, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import type { SessionInboxInfo, SessionInboxUser } from '@opencode-manager/shared/opencode'

export function QueuedMessagesPill({ pending }: { pending: SessionInboxInfo[] }) {
  const [expanded, setExpanded] = useState(false)
  const queued = useMemo(
    () => pending.filter((item): item is SessionInboxUser => item.type === 'user' && item.delivery === 'queue'),
    [pending],
  )

  if (queued.length === 0) return null

  return (
    <div className="flex flex-col-reverse items-start gap-2">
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
        <ul className="max-h-48 w-full overflow-auto rounded-xl border border-border bg-card/95 shadow-md backdrop-blur-sm">
          {queued.map((item) => (
            <li key={item.id} className="border-b border-border px-3 py-2 text-xs text-muted-foreground last:border-b-0">
              <p className="whitespace-pre-wrap break-words">{item.payload.text}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
