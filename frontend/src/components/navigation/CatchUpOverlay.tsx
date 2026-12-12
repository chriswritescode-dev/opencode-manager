import { useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { formatDistanceToNow } from 'date-fns'
import { CheckCircle2, ChevronRight, XCircle } from 'lucide-react'
import { getFormText } from '@opencode-manager/shared/notifications'
import type { PermissionReply } from '@opencode-manager/shared/opencode'
import type { UnreadScheduleRun } from '@/api/schedules'
import { BottomSheet, BottomSheetContent, BottomSheetHeader } from '@/components/ui/bottom-sheet'
import { Button } from '@/components/ui/button'
import { PermissionRequestDetails } from '@/components/session/PermissionRequestDetails'
import { useForms, usePermissions } from '@/contexts/event-context'
import { useMobileDrawer } from '@/hooks/useMobileDrawer'
import { useSessionPickerNavigation } from '@/hooks/useSessionPickerNavigation'
import { useMarkScheduleRunViewed, useUnreadScheduleRuns } from '@/hooks/useSchedules'
import { attentionKey, isSessionUnread, useSessionAttentionStore } from '@/stores/sessionAttentionStore'
import { cn } from '@/lib/utils'
import { showToast } from '@/lib/toast'
import { buildCatchUpQueue, type CatchUpCard, type CatchUpSession } from './catchUpQueue'

const SWIPE_AXIS_LOCK_PX = 8
const SWIPE_COMMIT_PX = 100
const SWIPE_MAX_PX = 140

interface SwipeGesture {
  x: number
  y: number
  axis: 'pending' | 'horizontal' | 'vertical'
}

interface SwipeableCardProps {
  kind: 'session' | 'report'
  onSwipeRight: () => void
  onSwipeLeft?: () => void
  children: ReactNode
}

function SwipeableCard({ kind, onSwipeRight, onSwipeLeft, children }: SwipeableCardProps) {
  const gesture = useRef<SwipeGesture | null>(null)
  const offsetRef = useRef(0)
  const horizontalDragRef = useRef(false)
  const [offset, setOffset] = useState(0)

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    gesture.current = { x: event.clientX, y: event.clientY, axis: 'pending' }
    horizontalDragRef.current = false
    offsetRef.current = 0
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = gesture.current
    if (!current) return
    const dx = event.clientX - current.x
    const dy = event.clientY - current.y
    if (current.axis === 'pending') {
      if (Math.abs(dx) < SWIPE_AXIS_LOCK_PX && Math.abs(dy) < SWIPE_AXIS_LOCK_PX) return
      current.axis = Math.abs(dx) > Math.abs(dy) ? 'horizontal' : 'vertical'
    }
    if (current.axis !== 'horizontal') return
    horizontalDragRef.current = true
    event.stopPropagation()
    const nextOffset = Math.max(-SWIPE_MAX_PX, Math.min(SWIPE_MAX_PX, dx))
    offsetRef.current = nextOffset
    setOffset(nextOffset)
  }

  const handleClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!horizontalDragRef.current) return
    horizontalDragRef.current = false
    event.preventDefault()
    event.stopPropagation()
  }

  const handlePointerEnd = () => {
    if (!gesture.current) return
    const committed = offsetRef.current
    gesture.current = null
    offsetRef.current = 0
    setOffset(0)
    if (committed >= SWIPE_COMMIT_PX) {
      onSwipeRight()
      return
    }
    if (committed <= -SWIPE_COMMIT_PX) onSwipeLeft?.()
  }

  return (
    <div
      data-catchup-card={kind}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onClickCapture={handleClickCapture}
      style={{
        transform: offset === 0 ? undefined : `translateX(${offset}px)`,
        transition: offset === 0 ? 'transform 150ms ease-out' : undefined,
      }}
      className="touch-pan-y rounded-2xl border border-border bg-card p-4"
    >
      {children}
    </div>
  )
}

type UndoAction = { kind: 'read'; sessionId: string } | { kind: 'skip'; sessionId: string }

export function CatchUpOverlay() {
  const navigate = useNavigate()
  const { overlay, close } = useMobileDrawer()
  const sessionNavigation = useSessionPickerNavigation({ mode: 'replace', onClose: close })
  const { current: permission, pendingCount: permissionCount, currentDirectory, respond, navigateToCurrent } =
    usePermissions()
  const { current: form, pendingCount: formCount, navigateToCurrent: navigateToForm } = useForms()
  const { data: unreadReports } = useUnreadScheduleRuns()
  const markRunViewed = useMarkScheduleRunViewed()
  const live = useSessionAttentionStore((state) => state.live)
  const records = useSessionAttentionStore((state) => state.records)
  const baselines = useSessionAttentionStore((state) => state.baselines)
  const markViewed = useSessionAttentionStore((state) => state.markViewed)
  const setUnread = useSessionAttentionStore((state) => state.setUnread)
  const [skipped, setSkipped] = useState<string[]>([])
  const [undo, setUndo] = useState<UndoAction | null>(null)
  const [isResponding, setIsResponding] = useState(false)
  const liveServerId = live.serverId

  const unreadSessions = useMemo<CatchUpSession[]>(() => {
    if (liveServerId === null) return []
    return Object.entries(live.sessions)
      .filter(([sessionId]) => !skipped.includes(sessionId))
      .filter(([sessionId, session]) =>
        isSessionUnread({
          record: records[attentionKey(liveServerId, sessionId)],
          baseline: baselines[liveServerId],
          activityAt: session.activityAt ?? 0,
        }),
      )
      .map(([sessionId, session]) => ({
        sessionId,
        title: session.title,
        path: session.path,
        activityAt: session.activityAt ?? 0,
      }))
  }, [baselines, live.sessions, liveServerId, records, skipped])

  const queue = useMemo(
    () =>
      buildCatchUpQueue({
        permission,
        permissionCount,
        form,
        formCount,
        unreadReports: unreadReports?.runs ?? [],
        unreadSessions,
      }),
    [form, formCount, permission, permissionCount, unreadReports?.runs, unreadSessions],
  )

  const top = queue[0]
  const waitingCount = Math.max(queue.length - 1, 0)

  const respondToPermission = async (response: PermissionReply) => {
    if (!permission) return
    setIsResponding(true)
    try {
      await respond(permission.id, permission.sessionID, response)
    } catch {
      showToast.error('Failed to respond to permission. Please try again.')
    } finally {
      setIsResponding(false)
    }
  }

  const openSession = (session: CatchUpSession) => {
    sessionNavigation.onNavigate(session.path)
  }

  const openReport = (run: UnreadScheduleRun) => {
    navigate(`/schedules?scheduleTab=runs&runId=${run.id}`, { replace: true })
  }

  const markSessionRead = (sessionId: string) => {
    if (liveServerId === null) return
    markViewed(liveServerId, sessionId, Date.now())
    setUndo({ kind: 'read', sessionId })
  }

  const keepSessionUnread = (sessionId: string) => {
    setSkipped((ids) => (ids.includes(sessionId) ? ids : [...ids, sessionId]))
    setUndo({ kind: 'skip', sessionId })
  }

  const undoLast = () => {
    if (!undo) return
    if (undo.kind === 'read') {
      if (liveServerId !== null) setUnread(liveServerId, undo.sessionId, true)
    } else {
      setSkipped((ids) => ids.filter((id) => id !== undo.sessionId))
    }
    setUndo(null)
  }

  const renderCard = (card: CatchUpCard) => {
    if (card.kind === 'permission') {
      return (
        <article data-catchup-card="permission" className="rounded-2xl border border-border bg-card p-4">
          <PermissionRequestDetails
            permission={card.permission}
            repoDirectory={currentDirectory}
            onOpenSession={navigateToCurrent}
          />
          <div className="mt-3 flex gap-2">
            <Button
              variant="outline"
              className="min-h-11 flex-1"
              disabled={isResponding}
              onClick={() => void respondToPermission('reject')}
            >
              Deny
            </Button>
            <Button
              className="min-h-11 flex-1"
              disabled={isResponding}
              onClick={() => void respondToPermission('once')}
            >
              Allow Once
            </Button>
          </div>
        </article>
      )
    }

    if (card.kind === 'form') {
      return (
        <article data-catchup-card="form" className="rounded-2xl border border-border bg-card p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Form</p>
          <p className="mt-1 text-sm font-medium text-foreground">
            {getFormText(card.form) || 'Input requested'}
          </p>
          <Button variant="outline" className="mt-3 min-h-11 w-full" onClick={navigateToForm}>
            Open session
          </Button>
        </article>
      )
    }

    if (card.kind === 'report') {
      const failed = card.run.status === 'failed'
      const StatusIcon = failed ? XCircle : CheckCircle2
      return (
        <SwipeableCard kind="report" onSwipeRight={() => markRunViewed.mutate(card.run.id)}>
          <div className="flex items-start gap-3">
            <StatusIcon
              className={cn('mt-1 size-4 shrink-0', failed ? 'text-destructive' : 'text-success')}
              aria-hidden="true"
            />
            <button
              type="button"
              onClick={() => openReport(card.run)}
              className="min-w-0 flex-1 text-left"
            >
              <span className="block truncate text-sm font-medium text-foreground">{card.run.jobName}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {card.run.repoName}
                {' · '}
                {formatDistanceToNow(card.run.finishedAt ?? card.run.startedAt, { addSuffix: true })}
              </span>
              {card.run.preview && (
                <span
                  className={cn(
                    'mt-1 block truncate text-xs',
                    failed ? 'text-destructive/80' : 'text-muted-foreground',
                  )}
                >
                  {card.run.preview}
                </span>
              )}
            </button>
          </div>
          <div className="mt-3 flex gap-2">
            <Button
              variant="outline"
              className="min-h-11 flex-1"
              disabled={markRunViewed.isPending}
              onClick={() => markRunViewed.mutate(card.run.id)}
            >
              Mark read
            </Button>
            <Button className="min-h-11 flex-1" onClick={() => openReport(card.run)}>
              Open
            </Button>
          </div>
        </SwipeableCard>
      )
    }

    return (
      <SwipeableCard
        kind="session"
        onSwipeRight={() => markSessionRead(card.session.sessionId)}
        onSwipeLeft={() => keepSessionUnread(card.session.sessionId)}
      >
        <button
          type="button"
          onClick={() => openSession(card.session)}
          className="flex w-full items-start gap-3 text-left"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-foreground">{card.session.title}</span>
            <span className="mt-1 block text-xs text-muted-foreground">Unread session</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
        <div className="mt-3 flex gap-2">
          <Button
            variant="outline"
            className="min-h-11 flex-1"
            onClick={() => markSessionRead(card.session.sessionId)}
          >
            Mark read
          </Button>
          <Button
            variant="ghost"
            className="min-h-11 flex-1"
            onClick={() => keepSessionUnread(card.session.sessionId)}
          >
            Keep unread
          </Button>
        </div>
      </SwipeableCard>
    )
  }

  return (
    <BottomSheet isOpen={overlay === 'catchup'} onClose={close} heightClass="h-[90dvh]" ariaLabel="Catch Up">
      <BottomSheetHeader title="Catch Up">
        <div className="mt-1 flex min-h-6 items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            {waitingCount > 0 ? `${waitingCount} more waiting` : 'Everything waiting on you, one card at a time.'}
          </p>
          {undo && (
            <Button variant="link" size="sm" className="h-auto min-h-11 shrink-0 px-2 text-xs" onClick={undoLast}>
              Undo
            </Button>
          )}
        </div>
      </BottomSheetHeader>
      <BottomSheetContent className="flex flex-col gap-3">
        {top ? (
          renderCard(top)
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center">
            <CheckCircle2 className="size-6 text-success" aria-hidden="true" />
            <p className="text-sm font-medium text-foreground">You're all caught up</p>
            <Button variant="outline" className="mt-2 min-h-11" onClick={close}>
              Close
            </Button>
          </div>
        )}
      </BottomSheetContent>
    </BottomSheet>
  )
}
