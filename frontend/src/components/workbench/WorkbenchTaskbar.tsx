import { useRef, type PointerEvent as ReactPointerEvent } from 'react'
import type { LucideIcon } from 'lucide-react'
import {
  ChevronDown,
  ChevronUp,
  Columns2,
  MessageSquare,
  PictureInPicture2,
  Plus,
  SquareTerminal,
  X,
} from 'lucide-react'
import { useCreateSession } from '@/hooks/useOpenCode'
import { cn } from '@/lib/utils'
import {
  WORKBENCH_DEFAULT_WINDOW_HEIGHT,
  WORKBENCH_DEFAULT_WINDOW_WIDTH,
  WORKBENCH_TEAR_OFF_THRESHOLD,
  anchorRectAtPointer,
} from '@/lib/workbench/workbenchGeometry'
import {
  frontmostFloatingId,
  workbenchTabKind,
  type WorkbenchTab,
} from '@/lib/workbench/workbenchReducer'
import { WorkbenchTabStatus } from './WorkbenchTabStatus'
import { useWorkbench } from './workbench-context'
import { useWorkbenchLaunchScope } from './useWorkbenchLaunchScope'

const KIND_ICONS: Record<'chat' | 'terminal' | 'paired', LucideIcon> = {
  chat: MessageSquare,
  terminal: SquareTerminal,
  paired: Columns2,
}

type TearOffGesture = {
  pointerId: number
  startY: number
}

function TaskbarTab({
  tab,
  active,
  backgroundFloating,
}: {
  tab: WorkbenchTab
  active: boolean
  backgroundFloating: boolean
}) {
  const workbench = useWorkbench()
  const gestureRef = useRef<TearOffGesture | null>(null)
  const tornRef = useRef(false)

  if (!workbench) return null

  const { activate, close, float, viewport } = workbench
  const KindIcon = KIND_ICONS[workbenchTabKind(tab)]
  const previousRect = tab.lastFloatingRect ?? tab.floatingRect
  const size = {
    width: previousRect?.width ?? WORKBENCH_DEFAULT_WINDOW_WIDTH,
    height: previousRect?.height ?? WORKBENCH_DEFAULT_WINDOW_HEIGHT,
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    tornRef.current = false
    gestureRef.current = { pointerId: event.pointerId, startY: event.clientY }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId || tornRef.current) return
    if (gesture.startY - event.clientY <= WORKBENCH_TEAR_OFF_THRESHOLD) return
    tornRef.current = true
    float(
      tab.id,
      anchorRectAtPointer({ x: event.clientX, y: event.clientY }, size, viewport),
    )
  }

  const handlePointerEnd = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    gestureRef.current = null
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId)
    }
  }

  const handleClick = () => {
    if (tornRef.current) {
      tornRef.current = false
      return
    }
    activate(tab.id)
  }

  return (
    <div
      data-workbench-taskbar-tab={tab.id}
      className={cn(
        'group relative flex max-w-[210px] shrink-0 items-center gap-1.5 border-r border-border px-2',
        active && 'bg-muted text-foreground',
        !active && !backgroundFloating && 'text-muted-foreground',
      )}
    >
      {(active || backgroundFloating) && (
        <span
          aria-hidden
          className={cn(
            'absolute inset-x-0 top-0 h-0.5',
            active ? 'bg-primary' : 'bg-muted-foreground',
          )}
        />
      )}
      <button
        type="button"
        aria-pressed={active}
        onClick={handleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
      >
        <WorkbenchTabStatus tab={tab} />
        <KindIcon className="h-3 w-3 shrink-0" />
        <span className="truncate">{tab.title}</span>
        {backgroundFloating && <PictureInPicture2 className="h-3 w-3 shrink-0" />}
      </button>
      <button
        type="button"
        aria-label={`Close ${tab.title}`}
        onClick={() => close(tab.id)}
        className={cn(
          'flex h-5 w-5 shrink-0 items-center justify-center text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100',
          active && 'opacity-100',
        )}
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  )
}

export function WorkbenchTaskbar() {
  const workbench = useWorkbench()
  const scope = useWorkbenchLaunchScope()
  const createSession = useCreateSession(scope?.directory, undefined, scope?.serverId)

  if (!workbench) return null

  const { state, dockAll, setDockExpanded } = workbench
  const frontmost = frontmostFloatingId(state)
  const tabs = state.tabs
  const floatingCount = tabs.filter((tab) => tab.mode === 'floating').length
  const dockedCount = tabs.length - floatingCount

  const handleNewChat = () => {
    if (!scope) return
    createSession.mutate(
      { agent: undefined },
      {
        onSuccess: (session) => {
          workbench.openSession({
            title: 'New chat',
            projectLabel: scope.projectLabel,
            serverId: scope.serverId,
            directory: scope.directory,
            repoId: scope.repoId,
            sessionId: session.id,
          })
        },
      },
    )
  }

  return (
    <div
      role="toolbar"
      aria-label="Workbench"
      data-workbench-taskbar=""
      className="flex h-8 w-full shrink-0 items-stretch border-t border-border bg-card text-xs text-foreground"
    >
      <div className="flex min-w-0 flex-1 items-stretch overflow-hidden">
        <button
          type="button"
          aria-label="New chat"
          onClick={handleNewChat}
          disabled={scope === null || createSession.isPending}
          className={cn(
            'flex h-full shrink-0 items-center justify-center gap-1 border-r border-border text-muted-foreground hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50',
            tabs.length === 0 ? 'px-2' : 'w-8',
          )}
        >
          <Plus className="h-3.5 w-3.5" />
          {tabs.length === 0 && <span>New chat</span>}
        </button>
        {tabs.length === 0 && (
          <span className="px-2 text-muted-foreground">No open workbench sessions</span>
        )}
        {tabs.map((tab) => {
          const backgroundFloating = tab.mode === 'floating' && frontmost !== tab.id
          const active =
            tab.mode === 'floating'
              ? frontmost === tab.id
              : state.dockExpanded && state.activeDockedTabId === tab.id
          return (
            <TaskbarTab
              key={tab.id}
              tab={tab}
              active={active}
              backgroundFloating={backgroundFloating}
            />
          )
        })}
      </div>
      <div className="flex shrink-0 items-stretch">
        {floatingCount > 0 && (
          <button
            type="button"
            onClick={dockAll}
            className="border-l border-border px-2 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            Dock all
          </button>
        )}
        <button
          type="button"
          aria-label={state.dockExpanded ? 'Collapse dock' : 'Expand dock'}
          onClick={() => setDockExpanded(!state.dockExpanded)}
          disabled={dockedCount === 0}
          className="flex items-center border-l border-border px-2 text-muted-foreground hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
        >
          {state.dockExpanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5" />
          )}
        </button>
        <span className="px-2 font-mono text-muted-foreground">
          {floatingCount}F·{dockedCount}D
        </span>
      </div>
    </div>
  )
}
