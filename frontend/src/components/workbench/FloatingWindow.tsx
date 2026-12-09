import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import type { LucideIcon } from 'lucide-react'
import {
  ArrowDownToLine,
  Columns2,
  Maximize2,
  MessageSquare,
  Minimize2,
  SquareTerminal,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  RESIZE_DIRECTIONS,
  cascadeFloatingRect,
  clampFloatingRect,
  resizeFloatingRect,
  type ResizeDirection,
  type WindowRect,
} from '@/lib/workbench/workbenchGeometry'
import { workbenchTabKind, type WorkbenchTab } from '@/lib/workbench/workbenchReducer'
import { WorkbenchLayoutSwitcher } from './WorkbenchLayoutSwitcher'
import { WorkbenchPaneSlot } from './WorkbenchPaneHost'
import { useWorkbench } from './workbench-context'

const KIND_ICONS: Record<'chat' | 'terminal' | 'paired', LucideIcon> = {
  chat: MessageSquare,
  terminal: SquareTerminal,
  paired: Columns2,
}

const RESIZE_HANDLE_CLASS: Record<ResizeDirection, string> = {
  n: 'left-2 right-2 top-0 h-1 cursor-ns-resize',
  s: 'left-2 right-2 bottom-0 h-1 cursor-ns-resize',
  e: 'top-2 bottom-2 right-0 w-1 cursor-ew-resize',
  w: 'top-2 bottom-2 left-0 w-1 cursor-ew-resize',
  ne: 'right-0 top-0 h-2 w-2 cursor-nesw-resize',
  nw: 'left-0 top-0 h-2 w-2 cursor-nwse-resize',
  se: 'right-0 bottom-0 h-2 w-2 cursor-nwse-resize',
  sw: 'left-0 bottom-0 h-2 w-2 cursor-nesw-resize',
}

const CORNERS: readonly ('nw' | 'ne' | 'se' | 'sw')[] = ['nw', 'ne', 'se', 'sw']

const CORNER_TICK_CLASS: Record<'nw' | 'ne' | 'se' | 'sw', string> = {
  nw: 'left-0 top-0 border-l-2 border-t-2',
  ne: 'right-0 top-0 border-r-2 border-t-2',
  se: 'right-0 bottom-0 border-r-2 border-b-2',
  sw: 'left-0 bottom-0 border-l-2 border-b-2',
}

const TITLE_BUTTON_CLASS =
  'flex h-6 w-6 items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground'

type TitleDrag = {
  pointerId: number
  startX: number
  startY: number
  startRect: WindowRect
}

type ResizeDrag = {
  pointerId: number
  direction: ResizeDirection
  startX: number
  startY: number
  startRect: WindowRect
}

export function FloatingWindow({
  tab,
  stackIndex,
  focused,
}: {
  tab: WorkbenchTab
  stackIndex: number
  focused: boolean
}) {
  const workbench = useWorkbench()
  const titleDragRef = useRef<TitleDrag | null>(null)
  const resizeDragRef = useRef<ResizeDrag | null>(null)
  const [titleDragRect, setTitleDragRect] = useState<WindowRect | null>(null)
  const [resizeDragRect, setResizeDragRect] = useState<WindowRect | null>(null)

  if (!workbench) return null

  const { state, viewport, raise, setFloatingRect, dock, close, toggleMaximize } = workbench
  const existingRects: WindowRect[] = []
  for (const candidate of state.tabs) {
    if (candidate.id !== tab.id && candidate.mode === 'floating' && candidate.floatingRect) {
      existingRects.push(candidate.floatingRect)
    }
  }
  const rect =
    titleDragRect ??
    resizeDragRect ??
    tab.floatingRect ??
    cascadeFloatingRect(existingRects, viewport)

  const targetIsButton = (target: EventTarget) =>
    target instanceof Element && target.closest('button') !== null

  const dragRectTo = (drag: TitleDrag, event: ReactPointerEvent<HTMLDivElement>): WindowRect =>
    clampFloatingRect(
      {
        ...drag.startRect,
        x: drag.startRect.x + event.clientX - drag.startX,
        y: drag.startRect.y + event.clientY - drag.startY,
      },
      viewport,
    )

  const handleTitlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || tab.maximized || targetIsButton(event.target)) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    titleDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startRect: rect,
    }
  }

  const handleTitlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = titleDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    setTitleDragRect(dragRectTo(drag, event))
  }

  const handleTitlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = titleDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    titleDragRef.current = null
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId)
    }
    setTitleDragRect(null)
    setFloatingRect(tab.id, dragRectTo(drag, event))
  }

  const handleTitlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = titleDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    titleDragRef.current = null
    setTitleDragRect(null)
  }

  const handleTitleDoubleClick = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (targetIsButton(event.target)) return
    toggleMaximize(tab.id)
  }

  const beginResize =
    (direction: ResizeDirection) => (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.currentTarget.setPointerCapture?.(event.pointerId)
      resizeDragRef.current = {
        pointerId: event.pointerId,
        direction,
        startX: event.clientX,
        startY: event.clientY,
        startRect: rect,
      }
    }

  const handleResizePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = resizeDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    setResizeDragRect(rectFromResize(drag, event, viewport))
  }

  const handleResizePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = resizeDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    resizeDragRef.current = null
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId)
    }
    setResizeDragRect(null)
    setFloatingRect(tab.id, rectFromResize(drag, event, viewport))
  }

  const handleResizePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = resizeDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    resizeDragRef.current = null
    setResizeDragRect(null)
  }

  const kind = workbenchTabKind(tab)
  const KindIcon = KIND_ICONS[kind]

  const style: CSSProperties = { zIndex: stackIndex + 1 }
  if (!tab.maximized) {
    style.left = rect.x
    style.top = rect.y
    style.width = rect.width
    style.height = rect.height
  }

  return (
    <section
      aria-label={`${tab.title} window`}
      data-workbench-window={tab.id}
      onPointerDownCapture={() => {
        if (!focused) raise(tab.id)
      }}
      onFocusCapture={() => {
        if (!focused) raise(tab.id)
      }}
      className={cn(
        'pointer-events-auto absolute flex flex-col overflow-hidden rounded-sm border bg-card text-card-foreground',
        focused ? 'border-primary shadow-lg' : 'border-border shadow-md',
        tab.maximized && 'inset-0',
      )}
      style={style}
    >
      <div
        data-workbench-titlebar=""
        className={cn(
          'flex h-7 shrink-0 select-none items-center gap-1 border-b border-border px-2',
          focused ? 'bg-card' : 'bg-muted',
          tab.maximized ? 'cursor-default' : 'cursor-move',
        )}
        onPointerDown={handleTitlePointerDown}
        onPointerMove={handleTitlePointerMove}
        onPointerUp={handleTitlePointerEnd}
        onPointerCancel={handleTitlePointerCancel}
        onLostPointerCapture={handleTitlePointerCancel}
        onDoubleClick={handleTitleDoubleClick}
      >
        <KindIcon className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-xs text-foreground">{tab.title}</span>
        <WorkbenchLayoutSwitcher tab={tab} compact />
        <button
          type="button"
          aria-label="Dock window"
          onClick={() => dock(tab.id)}
          className={TITLE_BUTTON_CLASS}
        >
          <ArrowDownToLine className="h-3 w-3" />
        </button>
        <button
          type="button"
          aria-label={tab.maximized ? 'Restore window' : 'Maximize window'}
          onClick={() => toggleMaximize(tab.id)}
          className={TITLE_BUTTON_CLASS}
        >
          {tab.maximized ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
        </button>
        <button
          type="button"
          aria-label={`Close ${tab.title}`}
          onClick={() => close(tab.id)}
          className={TITLE_BUTTON_CLASS}
        >
          <X className="h-3 w-3" />
        </button>
      </div>
      {!tab.maximized &&
        RESIZE_DIRECTIONS.map((direction) => (
          <div
            key={direction}
            data-resize-direction={direction}
            aria-hidden
            className={cn('absolute z-10', RESIZE_HANDLE_CLASS[direction])}
            onPointerDown={beginResize(direction)}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerEnd}
            onPointerCancel={handleResizePointerCancel}
            onLostPointerCapture={handleResizePointerCancel}
          />
        ))}
      {focused &&
        !tab.maximized &&
        CORNERS.map((corner) => (
          <span
            key={corner}
            aria-hidden
            className={cn(
              'pointer-events-none absolute z-20 h-2 w-2 border-primary',
              CORNER_TICK_CLASS[corner],
            )}
          />
        ))}
      <WorkbenchPaneSlot tabId={tab.id} className="flex min-h-0 flex-1" />
    </section>
  )
}

function rectFromResize(
  drag: ResizeDrag,
  event: ReactPointerEvent<HTMLDivElement>,
  viewport: { width: number; height: number },
): WindowRect {
  return resizeFloatingRect(
    drag.startRect,
    drag.direction,
    { dx: event.clientX - drag.startX, dy: event.clientY - drag.startY },
    viewport,
  )
}
