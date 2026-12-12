import { Inbox } from 'lucide-react'
import { useForms, usePermissions } from '@/contexts/event-context'
import { useUnreadScheduleRuns } from '@/hooks/useSchedules'
import { useMobileDrawer } from '@/hooks/useMobileDrawer'
import { useSessionAttentionStore } from '@/stores/sessionAttentionStore'

interface InboxCatchUpRowProps {
  isSearching?: boolean
}

export function InboxCatchUpRow({ isSearching = false }: InboxCatchUpRowProps) {
  const { pendingCount: permissionCount } = usePermissions()
  const { pendingCount: formCount } = useForms()
  const { data: unreadReports } = useUnreadScheduleRuns()
  const unreadCount = useSessionAttentionStore((state) => state.live.unreadCount)
  const { openCatchUp } = useMobileDrawer()

  const count = permissionCount + formCount + (unreadReports?.runs.length ?? 0) + unreadCount
  if (isSearching || count === 0) return null

  return (
    <button
      type="button"
      onClick={openCatchUp}
      className="mx-3 mt-3 flex min-h-11 items-center gap-3 rounded-2xl border border-border bg-card px-3 text-left"
    >
      <Inbox className="size-4 shrink-0 text-highlight" aria-hidden="true" />
      <span className="flex-1 text-sm font-medium text-foreground">Catch Up</span>
      <span className="text-xs text-muted-foreground">{count} waiting</span>
    </button>
  )
}
