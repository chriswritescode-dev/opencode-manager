import { ChevronLeft } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { useMobileDrawer } from '@/hooks/useMobileDrawer'
import { useForms, usePermissions } from '@/contexts/event-context'
import { useSessionAttentionStore } from '@/stores/sessionAttentionStore'

export interface DrawerTriggerNotice {
  kind: 'done' | 'needs-input'
  title: string
  path: string
}

interface DrawerTriggerButtonProps {
  className?: string
  currentSessionId?: string
  onBackToParent?: () => void
  notice?: DrawerTriggerNotice | null
}

interface DrawerAttentionBadgeProps {
  currentSessionId: string
}

function DrawerAttentionBadge({ currentSessionId }: DrawerAttentionBadgeProps) {
  const { pendingSessionIDs } = usePermissions()
  const { pendingSessionIDs: pendingFormSessionIDs } = useForms()
  const unreadCount = useSessionAttentionStore((state) => state.live.unreadCount)
  const needsInput = [...pendingSessionIDs, ...pendingFormSessionIDs].some((sessionId) => sessionId !== currentSessionId)
  if (!needsInput && unreadCount === 0) return null

  return (
    <span
      aria-hidden="true"
      data-testid="drawer-attention-badge"
      className={cn('absolute right-1 top-1 h-2 w-2 rounded-full', needsInput ? 'bg-warning' : 'bg-info')}
    />
  )
}

export function DrawerTriggerButton({
  className,
  currentSessionId,
  onBackToParent,
  notice,
}: DrawerTriggerButtonProps) {
  const { openDrawer } = useMobileDrawer()
  const navigate = useNavigate()

  if (notice) {
    const label = notice.kind === 'needs-input' ? 'Needs input' : 'Done'
    return (
      <div
        className={cn(
          'flex h-11 min-w-0 max-w-full items-center gap-1 rounded-full border border-border bg-card/90 pr-3',
          className,
        )}
      >
        <button
          type="button"
          onClick={openDrawer}
          aria-label="Open sessions"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground transition-colors hover:bg-accent"
        >
          <span
            aria-hidden="true"
            className={cn('h-2 w-2 rounded-full', notice.kind === 'needs-input' ? 'bg-warning' : 'bg-success')}
          />
        </button>
        <button
          type="button"
          onClick={() => navigate(notice.path)}
          data-testid="drawer-session-notice"
          className="min-w-0 truncate text-xs font-medium text-foreground"
        >
          {notice.title}
          <span className="text-muted-foreground"> · {label}</span>
        </button>
      </div>
    )
  }

  const isBack = onBackToParent !== undefined

  return (
    <button
      type="button"
      onClick={isBack ? onBackToParent : openDrawer}
      aria-label={isBack ? 'Back to parent session' : 'Open sessions'}
      className={cn(
        'relative flex h-11 w-11 items-center justify-center rounded-full text-foreground transition-colors hover:bg-accent',
        className,
      )}
    >
      {isBack ? (
        <ChevronLeft aria-hidden="true" className="h-5 w-5" />
      ) : (
        <span aria-hidden="true" className="flex w-5 flex-col gap-1">
          <span className="h-0.5 w-5 rounded-full bg-current" />
          <span className="h-0.5 w-5 rounded-full bg-current" />
        </span>
      )}
      {currentSessionId !== undefined && <DrawerAttentionBadge currentSessionId={currentSessionId} />}
    </button>
  )
}
