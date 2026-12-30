import { formatDistanceToNow } from 'date-fns'
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SideDrawer, SideDrawerContent, SideDrawerHeader } from '@/components/ui/side-drawer'
import { cn } from '@/lib/utils'
import { RunDetailPanel } from './RunDetailPanel'
import { formatRunBranch, getRunRepoName, getRunStatusIcon, getRunStatusLabel, getRunTitle, type ScheduleRunRow } from './schedule-run-display'
import { formatRunDuration } from './schedule-utils'
import { useScheduleRunDetail } from '@/hooks/useSchedules'

interface ScheduleRunDrawerProps {
  run: ScheduleRunRow | null
  open: boolean
  onClose: () => void
  onCancelRun: () => void
  cancelPending: boolean
  runLoading?: boolean
  runError?: boolean
  onRetry?: () => void
  onNextUnread?: () => void
  nextUnreadCount?: number
  onPrev?: () => void
  onNext?: () => void
}

export function ScheduleRunDrawer({
  run,
  open,
  onClose,
  onCancelRun,
  cancelPending,
  runLoading = false,
  runError = false,
  onRetry,
  onNextUnread,
  nextUnreadCount = 0,
  onPrev,
  onNext,
}: ScheduleRunDrawerProps) {
  const { data: detail, isLoading } = useScheduleRunDetail(run)
  const activeRun = detail ?? run

  const title = run ? getRunTitle(run) : 'Run'
  const repoName = run ? getRunRepoName(run) : null
  const branch = activeRun ? formatRunBranch(activeRun) : null

  const meta = activeRun ? (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span className="flex items-center gap-1.5">
        {getRunStatusIcon(activeRun.status)}
        <span>{getRunStatusLabel(activeRun.status)}</span>
      </span>
      {repoName && <span className="truncate">{repoName}</span>}
      <span title={new Date(activeRun.startedAt).toLocaleString()}>
        {activeRun.status === 'running' ? 'Running' : formatDistanceToNow(activeRun.startedAt, { addSuffix: true })}
      </span>
      <span className="tabular-nums">{formatRunDuration(activeRun)}</span>
      {branch && <span className="truncate font-mono">{branch}</span>}
    </div>
  ) : undefined

  const showNextUnread = Boolean(onNextUnread && nextUnreadCount > 0)
  const showNavigation = Boolean(onPrev || onNext)
  const showActions = showNextUnread || showNavigation

  return (
    <SideDrawer isOpen={open} onClose={onClose} side="right" widthClass="w-full sm:w-[min(880px,92vw)]" ariaLabel={title} enableSpeechOutsideSession>
      <SideDrawerHeader
        title={title}
        onClose={onClose}
        meta={meta}
        actions={showActions ? (
          <div className="flex w-full items-center justify-between gap-2 border-t border-border/60 pt-2 sm:w-auto sm:justify-end sm:border-t-0 sm:pt-0">
            {showNextUnread && (
              <Button
                variant="secondary"
                size="sm"
                className="h-8 gap-1.5 rounded-full border border-border/60 bg-secondary/70 px-3 text-xs font-medium hover:bg-secondary"
                aria-label={`Next unread (${nextUnreadCount})`}
                onClick={onNextUnread}
              >
                <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
                <span>Next unread</span>
                <span className="rounded-full bg-background/80 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums leading-none text-foreground">
                  {nextUnreadCount}
                </span>
              </Button>
            )}
            {showNavigation && (
              <div
                role="group"
                aria-label="Run navigation"
                className={cn(
                  'inline-flex items-center overflow-hidden rounded-lg border border-border bg-muted/30 divide-x divide-border',
                  !showNextUnread && 'ml-auto',
                )}
              >
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="h-8 w-8 rounded-none hover:bg-accent disabled:opacity-35"
                  aria-label="Previous run"
                  title="Previous run"
                  onClick={onPrev}
                  disabled={!onPrev}
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="h-8 w-8 rounded-none hover:bg-accent disabled:opacity-35"
                  aria-label="Next run"
                  title="Next run"
                  onClick={onNext}
                  disabled={!onNext}
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
        ) : undefined}
      />
      <SideDrawerContent className="flex min-h-0 flex-1 flex-col overflow-hidden p-0">
        {activeRun ? (
          <RunDetailPanel
            repoId={activeRun.repoId}
            serverId={activeRun.serverId}
            activeRun={activeRun}
            selectedRunLoading={isLoading && !detail}
            onCancelRun={onCancelRun}
            cancelRunPending={cancelPending}
          />
        ) : runLoading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : runError ? (
          <div className="flex h-full items-center justify-center p-6 text-center">
            <div className="space-y-3">
              <p className="text-lg font-semibold">Failed to load run</p>
              <p className="text-sm text-muted-foreground">The selected run could not be loaded.</p>
              {onRetry && (
                <Button variant="outline" onClick={onRetry}>
                  Retry
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex h-full items-center justify-center p-6 text-center">
            <div className="space-y-3">
              <p className="text-lg font-semibold">Run not found</p>
              <p className="text-sm text-muted-foreground">The requested run no longer exists.</p>
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
            </div>
          </div>
        )}
      </SideDrawerContent>
    </SideDrawer>
  )
}
