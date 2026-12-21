import { useEffect, useMemo, useRef, useState } from 'react'
import { Bot, Check, ChevronDown, ChevronUp, ExternalLink, Loader2, MoveDownRight, Square, Terminal } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import type { SessionMessageInfo } from '@opencode-manager/shared/opencode'
import { readShellOutput } from '@/api/opencode'
import { useOpenCodeServerId } from '@/contexts/opencode-server-context'
import { ActivitySpinner } from '@/components/ui/activity-spinner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useBackgroundSession, useChildSessionReconciliation } from '@/hooks/useOpenCode'
import { cn } from '@/lib/utils'
import { useDialogParam } from '@/hooks/useDialogParam'
import { useMultiRuns } from '@/hooks/useMultiRuns'
import { useKillShell, useSessionShells } from '@/hooks/useSessionShells'
import { useSessionStatus, type SessionStatusType } from '@/stores/sessionStatusStore'
import type { MultiRun, MultiRunTarget } from '@opencode-manager/shared/schemas'
import { BackgroundTaskStatusIcon } from './BackgroundTaskStatusIcon'
import {
  BACKGROUNDABLE_TOOLS,
  childLifecycle,
  collectBackgroundParts,
  isRunningLifecycle,
  lifecycleLabel,
  shellBackgroundTasks,
  shellLifecycle,
  subagentBackgroundTasks,
  type BackgroundTask,
  type BackgroundTaskLifecycle,
  type ShellRecord,
} from '@/lib/backgroundWork'

const SHELL_OUTPUT_LIMIT = 50_000
const SHELL_OUTPUT_POLL_INTERVAL_MS = 1000
const EMPTY_MULTI_RUNS: MultiRun[] = []

function hasBackgroundableWork(messages: SessionMessageInfo[]): boolean {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.type !== 'assistant' || message.time.completed !== undefined) continue
    return message.content.some(
      (part) => part.type === 'tool' && part.state.status === 'running' && BACKGROUNDABLE_TOOLS.has(part.name),
    )
  }
  return false
}

interface RunningMultiRunEntry {
  id: string
  runName: string
  model: string
}

function collectRunningMultiRunEntries(
  runs: MultiRun[],
  statuses: Record<string, SessionStatusType>,
): RunningMultiRunEntry[] {
  const entries: RunningMultiRunEntry[] = []
  for (const run of runs) {
    for (const entry of run.entries) {
      if (entry.status === 'starting') {
        entries.push({ id: `${run.id}:${entry.id}`, runName: run.name, model: entry.model })
        continue
      }
      if (entry.status !== 'started' || !entry.sessionId) continue
      const status = statuses[entry.sessionId]
      if (status && status.type !== 'idle') {
        entries.push({ id: `${run.id}:${entry.id}`, runName: run.name, model: entry.model })
      }
    }
  }
  return entries
}

interface ShellOutputState {
  output: string
  truncated: boolean
}

function appendShellOutput(previous: ShellOutputState, output: string, truncated: boolean): ShellOutputState {
  const next = previous.output + output
  if (next.length <= SHELL_OUTPUT_LIMIT) return { output: next, truncated: previous.truncated || truncated }
  return { output: next.slice(-SHELL_OUTPUT_LIMIT), truncated: true }
}

function useShellOutput(shellID: string, directory: string, running: boolean): ShellOutputState {
  const serverId = useOpenCodeServerId()
  const [state, setState] = useState<ShellOutputState>({ output: '', truncated: false })
  const cursorRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    let loading = false

    const load = async () => {
      if (loading) return
      loading = true
      let cursor = cursorRef.current
      let output = ''
      let truncated = false
      try {
        for (;;) {
          const chunk = await readShellOutput(shellID, directory, cursor, SHELL_OUTPUT_LIMIT, serverId)
          output += chunk.output
          if (chunk.truncated) truncated = true
          if (chunk.cursor <= cursor) break
          cursor = chunk.cursor
          if (cursor >= chunk.size) break
          const tail = chunk.size - SHELL_OUTPUT_LIMIT
          if (tail > cursor) {
            cursor = tail
            output = ''
            truncated = true
          }
        }
      } catch {
        return
      } finally {
        loading = false
        if (!cancelled) {
          cursorRef.current = cursor
          if (output || truncated) setState((previous) => appendShellOutput(previous, output, truncated))
        }
      }
    }

    void load()
    if (!running) {
      return () => {
        cancelled = true
      }
    }
    const interval = setInterval(() => void load(), SHELL_OUTPUT_POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [shellID, directory, running, serverId])

  return state
}

function ShellOutputView({ shell, directory, running }: { shell: ShellRecord; directory: string; running: boolean }) {
  const { output, truncated } = useShellOutput(shell.id, directory, running)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [output])

  return (
    <div className="max-h-[60vh] min-w-0 overflow-auto rounded bg-accent p-2">
      <pre className="whitespace-pre-wrap break-all text-xs">
        {truncated && <span className="text-muted-foreground">[earlier output omitted]{'\n'}</span>}
        {output || <span className="text-muted-foreground">{running ? 'Waiting for output…' : 'No output'}</span>}
      </pre>
      <div ref={bottomRef} />
    </div>
  )
}

function BackgroundTaskKindIcon({ task }: { task: BackgroundTask }) {
  return task.kind === 'shell'
    ? <Terminal className="h-3 w-3 shrink-0 text-success" />
    : <Bot className="h-3 w-3 shrink-0 text-info" />
}

function BackgroundTaskReconciler({ sessionID }: { sessionID: string }) {
  useChildSessionReconciliation(sessionID)
  return null
}

function BackgroundTaskRow({
  task,
  killShell,
  onChildSessionClick,
  onView,
  compact = false,
}: {
  task: BackgroundTask
  killShell: ReturnType<typeof useKillShell>
  onChildSessionClick?: (sessionId: string) => void
  onView: (shell: ShellRecord) => void
  compact?: boolean
}) {
  const labelContent = (
    <>
      <span className="mt-0.5 flex shrink-0">
        <BackgroundTaskKindIcon task={task} />
      </span>
      <span
        className={cn(
          'min-w-0 flex-1 line-clamp-2 text-left text-foreground',
          task.kind === 'shell' ? 'break-all font-mono' : 'break-words',
        )}
        title={task.label}
      >
        {task.label}
      </span>
    </>
  )
  return (
    <li
      className={cn(
        'flex min-w-0 flex-col gap-1.5 border-b border-border px-2.5 py-2 last:border-b-0',
        !compact && 'sm:flex-row sm:items-center sm:gap-2 sm:px-2 sm:py-1.5',
      )}
    >
      {task.kind === 'shell' && task.shell ? (
        <button
          type="button"
          onClick={() => onView(task.shell!)}
          className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
        >
          {labelContent}
        </button>
      ) : task.kind === 'subagent' && task.childSessionID && onChildSessionClick ? (
        <button
          type="button"
          onClick={() => onChildSessionClick(task.childSessionID!)}
          className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
        >
          {labelContent}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-start gap-1.5">{labelContent}</div>
      )}
      <div
        className={cn(
          'flex shrink-0 items-center justify-between gap-2 pl-5',
          !compact && 'sm:justify-end sm:pl-0',
        )}
      >
        <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
          <BackgroundTaskStatusIcon status={task.status} className="h-3 w-3" />
          {lifecycleLabel(task.status)}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {task.kind === 'shell' && task.shell && (
            <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => onView(task.shell!)}>
              Output
            </Button>
          )}
          {task.kind === 'shell' && task.status === 'running' && task.shell && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 gap-1 px-2 text-xs text-destructive hover:text-destructive"
              disabled={killShell.isPending && killShell.variables === task.shell.id}
              onClick={() => killShell.mutate(task.shell!.id)}
              aria-label={`Kill ${task.label}`}
            >
              <Square className="h-3 w-3" />
              Kill
            </Button>
          )}
          {task.kind === 'subagent' && task.childSessionID && onChildSessionClick && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 gap-1 px-2 text-xs"
              onClick={() => onChildSessionClick(task.childSessionID!)}
              aria-label={`View ${task.label}`}
            >
              <ExternalLink className="h-3 w-3" />
              View
            </Button>
          )}
        </div>
      </div>
    </li>
  )
}

interface BackgroundWorkBarProps {
  sessionID: string
  directory: string
  messages: SessionMessageInfo[]
  isSessionActive: boolean
  onChildSessionClick?: (sessionId: string) => void
  variant?: 'bar' | 'pill'
  multiRunTarget?: MultiRunTarget
}

export function BackgroundWorkBar({
  sessionID,
  directory,
  messages,
  isSessionActive,
  onChildSessionClick,
  variant = 'bar',
  multiRunTarget,
}: BackgroundWorkBarProps) {
  const isPill = variant === 'pill'
  const { shells, listLoaded } = useSessionShells(sessionID, directory)
  const collected = useMemo(() => collectBackgroundParts(messages), [messages])
  const childLifecycles = useSessionStatus(
    useShallow((state) => {
      const lifecycles: Record<string, BackgroundTaskLifecycle> = {}
      for (const part of collected.subagents) {
        lifecycles[part.childSessionID] = childLifecycle(
          state.statuses.get(part.childSessionID) ?? { type: 'idle' },
          state.knownSessions.has(part.childSessionID),
          state.outcomes.get(part.childSessionID),
        )
      }
      return lifecycles
    }),
  )
  const multiRunsQuery = useMultiRuns(multiRunTarget, isPill && multiRunTarget !== undefined)
  const multiRuns = multiRunsQuery.data ?? EMPTY_MULTI_RUNS
  const multiRunStatuses = useSessionStatus(
    useShallow((state) => {
      const statuses: Record<string, SessionStatusType> = {}
      for (const run of multiRuns) {
        for (const entry of run.entries) {
          if (entry.status !== 'started' || !entry.sessionId) continue
          statuses[entry.sessionId] = state.statuses.get(entry.sessionId) ?? { type: 'idle' }
        }
      }
      return statuses
    }),
  )
  const runningMultiRunEntries = useMemo(
    () => (isPill ? collectRunningMultiRunEntries(multiRuns, multiRunStatuses) : []),
    [isPill, multiRuns, multiRunStatuses],
  )
  const [, setMultiRunsOpen] = useDialogParam('multiRuns')
  const killShell = useKillShell(directory)
  const backgroundSession = useBackgroundSession()
  const [expanded, setExpanded] = useState(false)
  const [viewing, setViewing] = useState<ShellRecord | null>(null)

  const tasks = useMemo(
    () => [
      ...shellBackgroundTasks(shells, collected.shells, collected.shellNotices, listLoaded),
      ...subagentBackgroundTasks(collected.subagents, childLifecycles),
    ].filter((task) => isRunningLifecycle(task.status)),
    [shells, collected, listLoaded, childLifecycles],
  )

  const hasRunningTask = tasks.some((task) => isRunningLifecycle(task.status))
  const hasRunningMultiRun = runningMultiRunEntries.length > 0
  const canBackground = isSessionActive && hasBackgroundableWork(messages)
  const liveViewingShell = viewing ? shells.find((shell) => shell.id === viewing.id) : undefined
  const viewingShell = liveViewingShell ?? viewing
  const viewingRunning = liveViewingShell !== undefined && isRunningLifecycle(shellLifecycle(liveViewingShell))

  if (isPill) {
    if (tasks.length === 0 && !hasRunningMultiRun && viewing === null) return null
  } else if (!canBackground && tasks.length === 0 && viewing === null) {
    return null
  }

  const reconcilers = tasks.map((task) =>
    task.kind === 'subagent' && task.childSessionID ? (
      <BackgroundTaskReconciler key={`reconcile:${task.id}`} sessionID={task.childSessionID} />
    ) : null,
  )
  const taskRows = tasks.map((task) => (
    <BackgroundTaskRow
      key={`${task.kind}:${task.id}`}
      task={task}
      killShell={killShell}
      onChildSessionClick={onChildSessionClick}
      onView={setViewing}
      compact={isPill}
    />
  ))
  const shellDialog = (
    <Dialog open={viewing !== null} onOpenChange={(open) => { if (!open) setViewing(null) }}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-3xl overflow-hidden rounded-lg p-4 sm:p-6">
        <DialogHeader className="min-w-0 pr-6 text-left">
          <DialogTitle className="max-h-24 overflow-y-auto whitespace-pre-wrap break-all font-mono text-sm">
            {viewingShell?.command ?? viewing?.command}
          </DialogTitle>
          <div className="flex items-center justify-between gap-2 pt-1">
            <DialogDescription>
              {viewingRunning ? 'Running' : liveViewingShell === undefined ? 'Status unavailable' : 'Finished'}
            </DialogDescription>
            {viewingRunning && viewingShell && (
              <Button
                variant="destructive"
                size="sm"
                className="h-7 shrink-0 gap-1 px-2.5 text-xs"
                disabled={killShell.isPending && killShell.variables === viewingShell.id}
                onClick={() => killShell.mutate(viewingShell.id)}
                aria-label={`Kill ${viewingShell.command}`}
              >
                <Square className="h-3 w-3" />
                Kill
              </Button>
            )}
          </div>
        </DialogHeader>
        {viewingShell && <ShellOutputView key={viewingShell.id} shell={viewingShell} directory={directory} running={viewingRunning} />}
      </DialogContent>
    </Dialog>
  )

  if (isPill) {
    const runningCount = tasks.length + runningMultiRunEntries.length
    return (
      <div className={cn('flex max-w-full min-w-0 flex-col-reverse items-start gap-2 text-xs', expanded && 'w-full')}>
        {reconcilers}
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="flex min-h-9 w-fit items-center gap-1.5 rounded-full border border-border bg-card/95 px-3 text-foreground shadow-sm backdrop-blur-sm transition-colors hover:bg-accent"
          aria-expanded={expanded}
        >
          <ActivitySpinner className="text-warning" />
          {runningCount} running
          {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
        </button>
        {expanded && (
          <div className="max-h-56 w-full min-w-0 overflow-y-auto overflow-x-hidden rounded-xl border border-border bg-card/95 shadow-md backdrop-blur-sm">
            {tasks.length > 0 && <ul className="w-full min-w-0">{taskRows}</ul>}
            {hasRunningMultiRun && (
              <ul className="w-full min-w-0">
                {runningMultiRunEntries.map((entry) => (
                  <li key={entry.id} className="min-w-0 border-b border-border px-2 last:border-b-0">
                    <button
                      type="button"
                      onClick={() => setMultiRunsOpen(true)}
                      className="flex min-h-11 min-w-0 w-full items-center gap-2 text-left"
                    >
                      <ActivitySpinner className="shrink-0 text-info" />
                      <span className="min-w-0 flex-1 truncate">{entry.runName}</span>
                      <span className="max-w-[40%] truncate text-muted-foreground">{entry.model}</span>
                      <span className="flex shrink-0 items-center gap-1 text-info">
                        <ExternalLink className="h-3 w-3" />
                        View
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {shellDialog}
      </div>
    )
  }

  return (
    <div className="mb-1 flex flex-col gap-1 px-1 text-xs">
      {reconcilers}
      <div className="flex flex-wrap items-center gap-2">
        {canBackground && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1 text-xs"
            disabled={backgroundSession.isPending}
            onClick={() => backgroundSession.mutate(sessionID)}
            title="Let running shell commands and subagents continue in the background"
          >
            {backgroundSession.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <MoveDownRight className="h-3 w-3" />}
            Move to background
          </Button>
        )}
        {tasks.length > 0 && (
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            className="ml-auto flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-muted-foreground hover:text-foreground"
            aria-expanded={expanded}
          >
            {hasRunningTask
              ? <Loader2 className="h-3 w-3 animate-spin text-warning" />
              : <Check className="h-3 w-3 text-success" />}
            {tasks.length} background task{tasks.length === 1 ? '' : 's'}
            {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        )}
      </div>

      {expanded && tasks.length > 0 && (
        <ul className="min-w-0 overflow-hidden rounded-md border border-border bg-card">{taskRows}</ul>
      )}

      {shellDialog}
    </div>
  )
}
