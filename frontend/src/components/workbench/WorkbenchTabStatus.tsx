import { useForms, usePermissions } from '@/contexts/event-context'
import { useSessionStatus } from '@/stores/sessionStatusStore'
import { cn } from '@/lib/utils'
import type { WorkbenchTab } from '@/lib/workbench/workbenchReducer'

const RUNNING_STATUSES = new Set(['busy', 'retry', 'compact'])

export function WorkbenchTabStatus({ tab }: { tab: WorkbenchTab }) {
  const permissions = usePermissions()
  const forms = useForms()
  const status = useSessionStatus((state) =>
    tab.sessionId === undefined ? undefined : state.statuses.get(tab.sessionId),
  )

  const sessionId = tab.sessionId
  const pendingCount =
    (sessionId !== undefined && permissions.hasForSession(sessionId) ? 1 : 0) +
    (sessionId !== undefined && forms.hasForSession(sessionId) ? 1 : 0)

  const dotClass =
    pendingCount > 0
      ? 'bg-warning'
      : status !== undefined && RUNNING_STATUSES.has(status.type)
        ? 'bg-info'
        : sessionId === undefined
          ? 'bg-success'
          : 'bg-muted-foreground'

  return (
    <span className="flex shrink-0 items-center gap-1">
      <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', dotClass)} />
      {pendingCount > 0 && (
        <span
          aria-label={`${pendingCount} pending requests`}
          className="rounded-full bg-warning px-1 text-2xs text-background"
        >
          {pendingCount}
        </span>
      )}
    </span>
  )
}
