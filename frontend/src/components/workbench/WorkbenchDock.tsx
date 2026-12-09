import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { ChevronDown, Maximize2, Minimize2, PictureInPicture2 } from 'lucide-react'
import { useVcsInfo } from '@/hooks/useVcsInfo'
import { cn } from '@/lib/utils'
import {
  WORKBENCH_DOCK_DEFAULT_HEIGHT,
  WORKBENCH_DOCK_KEY_COARSE_STEP,
  WORKBENCH_DOCK_KEY_STEP,
  WORKBENCH_DOCK_MIN_HEIGHT,
  clampDockHeight,
  maxDockHeight,
} from '@/lib/workbench/workbenchGeometry'
import type { WorkbenchTab } from '@/lib/workbench/workbenchReducer'
import { WorkbenchLayoutSwitcher } from './WorkbenchLayoutSwitcher'
import { WorkbenchPaneSlot } from './WorkbenchPaneHost'
import { useWorkbench } from './workbench-context'

const MICRO_BUTTON_CLASS =
  'flex h-5 w-5 items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground'

type DockDrag = {
  pointerId: number
  startY: number
  startHeight: number
}

function findActiveDockedTab(
  tabs: readonly WorkbenchTab[],
  activeDockedTabId: string | null,
): WorkbenchTab | null {
  if (activeDockedTabId === null) return null
  return tabs.find((tab) => tab.id === activeDockedTabId && tab.mode === 'docked') ?? null
}

export function WorkbenchDock() {
  const workbench = useWorkbench()
  const dragRef = useRef<DockDrag | null>(null)
  const [dragHeight, setDragHeight] = useState<number | null>(null)
  const activeTab = workbench
    ? findActiveDockedTab(workbench.state.tabs, workbench.state.activeDockedTabId)
    : null
  const vcsQuery = useVcsInfo(activeTab?.directory, activeTab?.serverId)

  if (!workbench || activeTab === null || !workbench.state.dockExpanded) return null

  const { state, viewport, float, setDockExpanded, toggleDockMaximized, setDockHeight } = workbench
  const height = dragHeight ?? state.dockHeight
  const branch = vcsQuery.data?.branch.current
  const label = branch ? `${activeTab.projectLabel} · ${branch}` : activeTab.projectLabel

  const heightFromPointer = (drag: DockDrag, clientY: number) =>
    clampDockHeight(drag.startHeight - (clientY - drag.startY), viewport.height)

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: height,
    }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    setDragHeight(heightFromPointer(drag, event.clientY))
  }

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId)
    }
    setDockHeight(heightFromPointer(drag, event.clientY))
    setDragHeight(null)
  }

  const handlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    setDragHeight(null)
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? WORKBENCH_DOCK_KEY_COARSE_STEP : WORKBENCH_DOCK_KEY_STEP
    let next: number | null = null
    if (event.key === 'ArrowUp') next = height + step
    else if (event.key === 'ArrowDown') next = height - step
    else if (event.key === 'Home') next = WORKBENCH_DOCK_DEFAULT_HEIGHT
    if (next === null) return
    event.preventDefault()
    setDockHeight(next)
  }

  return (
    <section
      data-workbench-dock=""
      aria-label="Workbench dock"
      className={cn(
        'relative z-30 flex shrink-0 flex-col border-t border-border bg-background',
        state.dockMaximized && 'flex-1',
      )}
      style={state.dockMaximized ? undefined : { height }}
    >
      {!state.dockMaximized && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize workbench dock"
          aria-valuenow={height}
          aria-valuemin={WORKBENCH_DOCK_MIN_HEIGHT}
          aria-valuemax={maxDockHeight(viewport.height)}
          tabIndex={0}
          className="group flex h-1 w-full shrink-0 cursor-row-resize items-center justify-center focus-visible:outline-none"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerCancel}
          onLostPointerCapture={handlePointerCancel}
          onKeyDown={handleKeyDown}
        >
          <span
            aria-hidden
            className="h-0.5 w-6 rounded-full bg-border group-hover:bg-highlight group-focus-visible:bg-highlight"
          />
        </div>
      )}
      <div className="flex h-[1.625rem] shrink-0 items-center gap-2 border-b border-border bg-card px-2 text-xs">
        <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">{label}</span>
        <WorkbenchLayoutSwitcher tab={activeTab} />
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Pop out"
            onClick={() => float(activeTab.id)}
            className={MICRO_BUTTON_CLASS}
          >
            <PictureInPicture2 className="h-3 w-3" />
          </button>
          <button
            type="button"
            aria-label={state.dockMaximized ? 'Restore dock' : 'Maximize dock'}
            onClick={toggleDockMaximized}
            className={MICRO_BUTTON_CLASS}
          >
            {state.dockMaximized ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
          </button>
          <button
            type="button"
            aria-label="Collapse dock"
            onClick={() => setDockExpanded(false)}
            className={MICRO_BUTTON_CLASS}
          >
            <ChevronDown className="h-3 w-3" />
          </button>
        </div>
      </div>
      <WorkbenchPaneSlot tabId={activeTab.id} className="flex min-h-0 flex-1" />
    </section>
  )
}
