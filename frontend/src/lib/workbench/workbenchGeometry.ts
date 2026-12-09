export type WindowRect = { x: number; y: number; width: number; height: number }

export type WorkbenchViewport = { width: number; height: number }

export type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

export const RESIZE_DIRECTIONS: readonly ResizeDirection[] = [
  'n',
  's',
  'e',
  'w',
  'ne',
  'nw',
  'se',
  'sw',
]

export const WORKBENCH_MIN_WIDTH = 360
export const WORKBENCH_MIN_HEIGHT = 240
export const WORKBENCH_TASKBAR_HEIGHT = 32
export const WORKBENCH_TITLEBAR_HEIGHT = 28
export const WORKBENCH_DOCK_MIN_HEIGHT = 180
export const WORKBENCH_DOCK_DEFAULT_HEIGHT = 280
export const WORKBENCH_MAIN_MIN_HEIGHT = 160
export const WORKBENCH_FLOATING_Z_BASE = 42
export const WORKBENCH_TITLEBAR_GRAB = 96
export const WORKBENCH_TEAR_OFF_THRESHOLD = 28
export const WORKBENCH_CASCADE_STEP = 28
export const WORKBENCH_DOCK_KEY_STEP = 16
export const WORKBENCH_DOCK_KEY_COARSE_STEP = 64
export const WORKBENCH_DEFAULT_WINDOW_WIDTH = 720
export const WORKBENCH_DEFAULT_WINDOW_HEIGHT = 480

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum)
}

function roundRect(rect: WindowRect): WindowRect {
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  }
}

export function clampFloatingRect(rect: WindowRect, viewport: WorkbenchViewport): WindowRect {
  const minimumWidth = Math.min(WORKBENCH_MIN_WIDTH, viewport.width)
  const minimumHeight = Math.min(WORKBENCH_MIN_HEIGHT, viewport.height)
  const width = Math.round(clamp(rect.width, minimumWidth, viewport.width))
  const height = Math.round(clamp(rect.height, minimumHeight, viewport.height))
  const x = Math.round(
    clamp(
      rect.x,
      WORKBENCH_TITLEBAR_GRAB - width,
      viewport.width - WORKBENCH_TITLEBAR_GRAB,
    ),
  )
  const y = Math.round(
    clamp(rect.y, 0, Math.max(0, viewport.height - WORKBENCH_TITLEBAR_HEIGHT)),
  )
  return { x, y, width, height }
}

export function resizeFloatingRect(
  start: WindowRect,
  direction: ResizeDirection,
  delta: { dx: number; dy: number },
  viewport: WorkbenchViewport,
): WindowRect {
  let { x, y, width, height } = start

  if (direction.includes('e')) {
    width = clamp(
      start.width + delta.dx,
      WORKBENCH_MIN_WIDTH,
      Math.max(WORKBENCH_MIN_WIDTH, viewport.width - start.x),
    )
  }

  if (direction.includes('w')) {
    const right = start.x + start.width
    x = clamp(start.x + delta.dx, Math.min(0, start.x), right - WORKBENCH_MIN_WIDTH)
    width = right - x
  }

  if (direction.includes('s')) {
    height = clamp(
      start.height + delta.dy,
      WORKBENCH_MIN_HEIGHT,
      Math.max(WORKBENCH_MIN_HEIGHT, viewport.height - start.y),
    )
  }

  if (direction.includes('n')) {
    const bottom = start.y + start.height
    y = clamp(start.y + delta.dy, Math.min(0, start.y), bottom - WORKBENCH_MIN_HEIGHT)
    height = bottom - y
  }

  return roundRect({ x, y, width, height })
}

export function cascadeFloatingRect(
  existingRects: readonly WindowRect[],
  viewport: WorkbenchViewport,
): WindowRect {
  const index = existingRects.length % 8
  return clampFloatingRect(
    {
      x: 64 + index * WORKBENCH_CASCADE_STEP,
      y: 48 + index * WORKBENCH_CASCADE_STEP,
      width: Math.min(WORKBENCH_DEFAULT_WINDOW_WIDTH, viewport.width - 64),
      height: Math.min(WORKBENCH_DEFAULT_WINDOW_HEIGHT, viewport.height - 64),
    },
    viewport,
  )
}

export function anchorRectAtPointer(
  pointer: { x: number; y: number },
  size: { width: number; height: number },
  viewport: WorkbenchViewport,
): WindowRect {
  return clampFloatingRect(
    {
      x: pointer.x - Math.min(120, size.width / 2),
      y: pointer.y - WORKBENCH_TITLEBAR_HEIGHT / 2,
      width: size.width,
      height: size.height,
    },
    viewport,
  )
}

export function maxDockHeight(viewportHeight: number): number {
  return Math.max(WORKBENCH_DOCK_MIN_HEIGHT, viewportHeight - WORKBENCH_MAIN_MIN_HEIGHT)
}

export function clampDockHeight(height: number, viewportHeight: number): number {
  return Math.round(clamp(height, WORKBENCH_DOCK_MIN_HEIGHT, maxDockHeight(viewportHeight)))
}
