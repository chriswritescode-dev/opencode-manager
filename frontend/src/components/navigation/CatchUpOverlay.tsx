import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { formatDistanceToNow } from 'date-fns'
import { useQuery } from '@tanstack/react-query'
import { Check, CheckCircle2, ChevronRight, Loader2, XCircle } from 'lucide-react'
import { getFormText } from '@opencode-manager/shared/notifications'
import type { PermissionReply, SessionInboxInfo } from '@opencode-manager/shared/opencode'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { listSessionMessages } from '@/api/opencode'
import type { UnreadScheduleRun } from '@/api/schedules'
import { BottomSheet, BottomSheetContent, BottomSheetHeader } from '@/components/ui/bottom-sheet'
import { Button } from '@/components/ui/button'
import { MessageThread } from '@/components/message/MessageThread'
import { ScheduleRunMarkdown } from '@/components/schedules/ScheduleRunMarkdown'
import { PermissionRequestDetails } from '@/components/session/PermissionRequestDetails'
import { OpenCodeServerContext } from '@/contexts/opencode-server-context'
import { useForms, usePermissions } from '@/contexts/event-context'
import { useMobileDrawer } from '@/hooks/useMobileDrawer'
import { useSessionPickerNavigation } from '@/hooks/useSessionPickerNavigation'
import {
  useMarkAllScheduleRunsViewed,
  useMarkScheduleRunViewed,
  useScheduleRunDetail,
  useUnreadScheduleRuns,
} from '@/hooks/useSchedules'
import {
  attentionKey,
  isSessionUnread,
  useSessionAttentionStore,
  type SessionAttentionRecord,
} from '@/stores/sessionAttentionStore'
import { serverScopedKey } from '@/lib/serverScope'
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
  className?: string
  children: ReactNode
}

function SwipeableCard({ kind, onSwipeRight, onSwipeLeft, className, children }: SwipeableCardProps) {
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
      className={cn('touch-pan-y rounded-2xl border border-border bg-card p-4', className)}
    >
      {children}
    </div>
  )
}

type UndoAction =
  | { kind: 'read'; sessionId: string }
  | { kind: 'skip'; sessionId: string }
  | { kind: 'bulk-read'; serverId: string; snapshot: Record<string, SessionAttentionRecord | undefined> }

interface CatchUpReportCardProps {
  run: UnreadScheduleRun
  isMarkingRead: boolean
  onMarkRead: () => void
  onOpen: () => void
}

function CatchUpReportCard({ run, isMarkingRead, onMarkRead, onOpen }: CatchUpReportCardProps) {
  const { data: detail, isLoading } = useScheduleRunDetail(run)
  const failed = run.status === 'failed'
  const StatusIcon = failed ? XCircle : CheckCircle2
  const responseText = detail?.responseText ?? run.responseText
  const errorText = detail?.errorText ?? run.errorText
  const logText = detail?.logText ?? run.logText

  return (
    <SwipeableCard kind="report" onSwipeRight={onMarkRead} className="mb-4 flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-start gap-3">
        <StatusIcon
          className={cn('mt-1 size-4 shrink-0', failed ? 'text-destructive' : 'text-success')}
          aria-hidden="true"
        />
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
          <span className="block truncate text-sm font-medium text-foreground">{run.jobName}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {run.repoName}
            {' · '}
            {formatDistanceToNow(run.finishedAt ?? run.startedAt, { addSuffix: true })}
          </span>
        </button>
      </div>
      <div
        className="mt-3 min-h-0 flex-1 overflow-y-auto rounded-xl border border-border/60 bg-background/60 px-3 py-2.5"
        onPointerDown={(event) => event.stopPropagation()}
      >
        {failed && errorText ? (
          <>
            <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-5 text-destructive">{errorText}</pre>
            {responseText && (
              <div className="mt-3 border-t border-border/60 pt-3">
                <ScheduleRunMarkdown content={responseText} />
              </div>
            )}
          </>
        ) : responseText ? (
          <ScheduleRunMarkdown content={responseText} />
        ) : isLoading ? (
          <>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              Loading preview…
            </div>
            {run.preview && (
              <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground">
                {run.preview}
              </p>
            )}
          </>
        ) : logText ? (
          <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-5 text-muted-foreground">{logText}</pre>
        ) : run.preview ? (
          <p
            className={cn(
              'whitespace-pre-wrap break-words text-xs leading-relaxed',
              failed ? 'text-destructive/80' : 'text-muted-foreground',
            )}
          >
            {run.preview}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">No output captured.</p>
        )}
      </div>
      <div className="mt-3 flex shrink-0 gap-2">
        <Button variant="outline" className="min-h-11 flex-1" disabled={isMarkingRead} onClick={onMarkRead}>
          Mark read
        </Button>
        <Button className="min-h-11 flex-1" onClick={onOpen}>
          Open
        </Button>
      </div>
    </SwipeableCard>
  )
}

const CATCHUP_PREVIEW_MESSAGE_LIMIT = 20
const EMPTY_PENDING: SessionInboxInfo[] = []
const EMPTY_REPORTS: UnreadScheduleRun[] = []

function sessionSubtitle(session: Pick<CatchUpSession, 'projectName' | 'activityAt'>): string {
  if (!session.projectName) return 'Unread session'
  if (session.activityAt <= 0) return session.projectName
  return `${session.projectName} · ${formatDistanceToNow(session.activityAt, { addSuffix: true })}`
}

interface CatchUpSelectRowProps {
  title: string
  subtitle: string
  selected: boolean
  onToggle: () => void
  badge?: string
  statusIcon?: ReactNode
}

function CatchUpSelectRow({ title, subtitle, selected, onToggle, badge, statusIcon }: CatchUpSelectRowProps) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      onClick={onToggle}
      className={cn(
        'flex w-full items-center gap-3 rounded-2xl border border-border bg-card p-4 text-left transition-colors',
        selected && 'border-primary bg-accent',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'flex size-5 shrink-0 items-center justify-center rounded border',
          selected ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background',
        )}
      >
        {selected && <Check className="size-3.5" />}
      </span>
      {statusIcon}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{title}</span>
        <span className="mt-1 block truncate text-xs text-muted-foreground">{subtitle}</span>
      </span>
      {badge && (
        <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
          {badge}
        </span>
      )}
    </button>
  )
}

interface CatchUpSessionCardProps {
  session: CatchUpSession
  serverId: string
  onMarkRead: () => void
  onKeepUnread: () => void
  onOpen: () => void
}

function CatchUpSessionCard({ session, serverId, onMarkRead, onKeepUnread, onOpen }: CatchUpSessionCardProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const scrolledSessionRef = useRef<string | null>(null)
  const { data, isLoading, isError } = useQuery({
    queryKey: serverScopedKey(['opencode', 'session-preview', session.sessionId], serverId),
    queryFn: () => listSessionMessages(session.sessionId, { limit: CATCHUP_PREVIEW_MESSAGE_LIMIT }, serverId),
    staleTime: 30_000,
  })
  const messages = data?.messages ?? []

  useEffect(() => {
    const element = scrollRef.current
    if (!data || !element) return
    if (scrolledSessionRef.current === session.sessionId) return
    scrolledSessionRef.current = session.sessionId
    element.scrollTop = element.scrollHeight
  }, [data, session.sessionId])

  const subtitle = sessionSubtitle(session)

  return (
    <SwipeableCard
      kind="session"
      onSwipeRight={onMarkRead}
      onSwipeLeft={onKeepUnread}
      className="mb-4 flex min-h-0 flex-1 flex-col"
    >
      <button type="button" onClick={onOpen} className="flex w-full shrink-0 items-start gap-3 text-left">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">{session.title}</span>
          <span className="mt-1 block truncate text-xs text-muted-foreground">{subtitle}</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
      <div
        ref={scrollRef}
        className="mt-3 min-h-0 flex-1 overflow-y-auto rounded-xl border border-border/60 bg-background/60 px-2 py-2"
        onPointerDown={(event) => event.stopPropagation()}
      >
        {isLoading ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            Loading preview…
          </div>
        ) : isError ? (
          <p className="px-1 py-0.5 text-xs text-muted-foreground">Failed to load session preview.</p>
        ) : messages.length === 0 ? (
          <p className="px-1 py-0.5 text-xs text-muted-foreground">No messages yet.</p>
        ) : (
          <OpenCodeServerContext.Provider value={serverId}>
            <MessageThread
              sessionID={session.sessionId}
              directory={session.directory}
              messages={messages}
              pending={EMPTY_PENDING}
              readOnly
            />
          </OpenCodeServerContext.Provider>
        )}
      </div>
      <div className="mt-3 flex shrink-0 gap-2">
        <Button variant="outline" className="min-h-11 flex-1" onClick={onMarkRead}>
          Mark read
        </Button>
        <Button variant="ghost" className="min-h-11 flex-1" onClick={onKeepUnread}>
          Keep unread
        </Button>
      </div>
    </SwipeableCard>
  )
}

export function CatchUpOverlay() {
  const navigate = useNavigate()
  const { overlay, close } = useMobileDrawer()
  const sessionNavigation = useSessionPickerNavigation({ mode: 'replace', onClose: close })
  const { current: permission, pendingCount: permissionCount, currentDirectory, respond, navigateToCurrent } =
    usePermissions()
  const { current: form, pendingCount: formCount, navigateToCurrent: navigateToForm } = useForms()
  const { data: unreadReports } = useUnreadScheduleRuns()
  const markRunViewed = useMarkScheduleRunViewed()
  const markAllRunsViewed = useMarkAllScheduleRunsViewed({ silent: true })
  const live = useSessionAttentionStore((state) => state.live)
  const records = useSessionAttentionStore((state) => state.records)
  const baselines = useSessionAttentionStore((state) => state.baselines)
  const markViewed = useSessionAttentionStore((state) => state.markViewed)
  const markManyViewed = useSessionAttentionStore((state) => state.markManyViewed)
  const restoreRecords = useSessionAttentionStore((state) => state.restoreRecords)
  const setUnread = useSessionAttentionStore((state) => state.setUnread)
  const [skipped, setSkipped] = useState<string[]>([])
  const [undo, setUndo] = useState<UndoAction | null>(null)
  const [isResponding, setIsResponding] = useState(false)
  const [isSelecting, setIsSelecting] = useState(false)
  const [selectedReportIds, setSelectedReportIds] = useState<number[]>([])
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([])
  const [isBulkPending, setIsBulkPending] = useState(false)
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
        projectName: session.projectName,
        directory: session.directory,
      }))
  }, [baselines, live.sessions, liveServerId, records, skipped])

  const reports = unreadReports?.runs ?? EMPTY_REPORTS
  const unreadCount = reports.length + unreadSessions.length
  const selectedReports = useMemo(
    () => reports.filter((run) => selectedReportIds.includes(run.id)),
    [reports, selectedReportIds],
  )
  const selectedSessions = useMemo(
    () => unreadSessions.filter((session) => selectedSessionIds.includes(session.sessionId)),
    [selectedSessionIds, unreadSessions],
  )
  const selectedCount = selectedReports.length + selectedSessions.length
  const allSelected = unreadCount > 0 && selectedCount === unreadCount
  const bulkBusy = isBulkPending || markAllRunsViewed.isPending

  const queue = useMemo(
    () =>
      buildCatchUpQueue({
        permission,
        permissionCount,
        form,
        formCount,
        unreadReports: reports,
        unreadSessions,
      }),
    [form, formCount, permission, permissionCount, reports, unreadSessions],
  )

  const top = queue[0]
  const waitingCount = Math.max(queue.length - 1, 0)

  useEffect(() => {
    if (overlay !== 'catchup' || unreadCount === 0) {
      setIsSelecting(false)
      setSelectedReportIds([])
      setSelectedSessionIds([])
    }
  }, [overlay, unreadCount])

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

  const exitSelectMode = () => {
    setIsSelecting(false)
    setSelectedReportIds([])
    setSelectedSessionIds([])
  }

  const toggleSelectMode = () => {
    if (isSelecting) {
      exitSelectMode()
      return
    }
    setIsSelecting(true)
    setSelectedReportIds([])
    setSelectedSessionIds([])
  }

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedReportIds([])
      setSelectedSessionIds([])
      return
    }
    setSelectedReportIds(reports.map((run) => run.id))
    setSelectedSessionIds(unreadSessions.map((session) => session.sessionId))
  }

  const toggleReportSelection = (runId: number) => {
    setSelectedReportIds((ids) => (ids.includes(runId) ? ids.filter((id) => id !== runId) : [...ids, runId]))
  }

  const toggleSessionSelection = (sessionId: string) => {
    setSelectedSessionIds((ids) =>
      ids.includes(sessionId) ? ids.filter((id) => id !== sessionId) : [...ids, sessionId],
    )
  }

  const captureSessionSnapshot = (serverId: string, sessions: readonly CatchUpSession[]) => {
    const snapshot: Record<string, SessionAttentionRecord | undefined> = {}
    for (const session of sessions) {
      snapshot[session.sessionId] = records[attentionKey(serverId, session.sessionId)]
    }
    return snapshot
  }

  const discardAllUnread = async () => {
    if (bulkBusy) return
    const hasReports = reports.length > 0 || (unreadReports?.total ?? 0) > 0
    setIsBulkPending(true)
    try {
      if (hasReports) {
        try {
          await markAllRunsViewed.mutateAsync()
        } catch {
          showToast.error('Failed to mark reports read. Please try again.')
          return
        }
      }
      if (unreadSessions.length > 0 && liveServerId !== null) {
        const snapshot = captureSessionSnapshot(liveServerId, unreadSessions)
        markManyViewed(
          liveServerId,
          unreadSessions.map((session) => session.sessionId),
          Date.now(),
        )
        setUndo({ kind: 'bulk-read', serverId: liveServerId, snapshot })
      }
    } finally {
      setIsBulkPending(false)
    }
  }

  const discardSelected = async () => {
    if (bulkBusy || selectedCount === 0) return
    setIsBulkPending(true)
    let reportError = false
    let failedReportIds: number[] = []
    try {
      if (selectedReports.length > 0) {
        const allReportsSelected =
          reports.length > 0 &&
          selectedReports.length === reports.length &&
          (unreadReports?.total ?? reports.length) <= reports.length
        if (allReportsSelected) {
          try {
            await markAllRunsViewed.mutateAsync()
          } catch {
            reportError = true
            failedReportIds = selectedReports.map((run) => run.id)
          }
        } else {
          for (const run of selectedReports) {
            try {
              await markRunViewed.mutateAsync(run.id)
            } catch {
              failedReportIds.push(run.id)
            }
          }
          reportError = failedReportIds.length > 0
        }
      }
      if (selectedSessions.length > 0 && liveServerId !== null) {
        const snapshot = captureSessionSnapshot(liveServerId, selectedSessions)
        markManyViewed(
          liveServerId,
          selectedSessions.map((session) => session.sessionId),
          Date.now(),
        )
        setUndo({ kind: 'bulk-read', serverId: liveServerId, snapshot })
      }
      if (reportError) {
        showToast.error('Failed to mark reports read. Please try again.')
        setSelectedReportIds(failedReportIds)
        setSelectedSessionIds([])
      } else {
        exitSelectMode()
      }
    } finally {
      setIsBulkPending(false)
    }
  }

  const undoLast = () => {
    if (!undo) return
    if (undo.kind === 'read') {
      if (liveServerId !== null) setUnread(liveServerId, undo.sessionId, true)
    } else if (undo.kind === 'bulk-read') {
      restoreRecords(undo.serverId, undo.snapshot)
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
            showAlwaysScope={false}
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
      return (
        <CatchUpReportCard
          key={card.run.id}
          run={card.run}
          isMarkingRead={markRunViewed.isPending}
          onMarkRead={() => markRunViewed.mutate(card.run.id)}
          onOpen={() => openReport(card.run)}
        />
      )
    }

    return (
      <CatchUpSessionCard
        key={card.session.sessionId}
        session={card.session}
        serverId={liveServerId ?? LOCAL_OPENCODE_SERVER_ID}
        onMarkRead={() => markSessionRead(card.session.sessionId)}
        onKeepUnread={() => keepSessionUnread(card.session.sessionId)}
        onOpen={() => openSession(card.session)}
      />
    )
  }

  return (
    <BottomSheet isOpen={overlay === 'catchup'} onClose={close} heightClass="h-[90dvh]" ariaLabel="Catch Up">
      <BottomSheetHeader title="Catch Up">
        <div className="mt-1 flex min-h-6 items-center justify-between gap-2">
          <p className="truncate text-xs text-muted-foreground">
            {waitingCount > 0 ? `${waitingCount} more waiting` : 'Everything waiting on you, one card at a time.'}
          </p>
          {undo && !isSelecting && (
            <Button variant="link" size="sm" className="h-auto min-h-11 shrink-0 px-2 text-xs" onClick={undoLast}>
              Undo
            </Button>
          )}
        </div>
        {(isSelecting || unreadCount > 0) && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {isSelecting ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11 flex-1"
                  disabled={bulkBusy}
                  onClick={toggleSelectAll}
                >
                  {allSelected ? 'Deselect all' : 'Select all'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-11 flex-1"
                  disabled={bulkBusy}
                  onClick={exitSelectMode}
                >
                  Cancel
                </Button>
              </>
            ) : (
              <>
                {unreadCount > 1 && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-11 flex-1"
                    disabled={bulkBusy}
                    onClick={toggleSelectMode}
                  >
                    Select
                  </Button>
                )}
                {unreadCount > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-11 flex-1"
                    disabled={bulkBusy}
                    onClick={() => void discardAllUnread()}
                  >
                    Mark all read
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </BottomSheetHeader>
      <BottomSheetContent className={cn('flex flex-col gap-3', isSelecting && 'overflow-hidden')}>
        {isSelecting && unreadCount > 0 ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pb-2">
              {reports.map((run) => {
                const failed = run.status === 'failed'
                const StatusIcon = failed ? XCircle : CheckCircle2
                return (
                  <CatchUpSelectRow
                    key={`report-${run.id}`}
                    title={run.jobName}
                    subtitle={`${run.repoName} · ${formatDistanceToNow(run.finishedAt ?? run.startedAt, { addSuffix: true })}`}
                    selected={selectedReportIds.includes(run.id)}
                    onToggle={() => toggleReportSelection(run.id)}
                    badge="Report"
                    statusIcon={
                      <StatusIcon
                        className={cn('size-4 shrink-0', failed ? 'text-destructive' : 'text-success')}
                        aria-hidden="true"
                      />
                    }
                  />
                )
              })}
              {[...unreadSessions]
                .sort((left, right) => right.activityAt - left.activityAt)
                .map((session) => (
                  <CatchUpSelectRow
                    key={`session-${session.sessionId}`}
                    title={session.title}
                    subtitle={sessionSubtitle(session)}
                    selected={selectedSessionIds.includes(session.sessionId)}
                    onToggle={() => toggleSessionSelection(session.sessionId)}
                  />
                ))}
            </div>
            <div className="sticky bottom-0 flex shrink-0 gap-2 border-t border-border bg-background pt-3 pb-3">
              <Button
                className="min-h-11 flex-1"
                disabled={selectedCount === 0 || bulkBusy}
                onClick={() => void discardSelected()}
              >
                {bulkBusy ? 'Marking read…' : `Mark ${selectedCount} read`}
              </Button>
            </div>
          </div>
        ) : top ? (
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
