const AXIS_LOCK_PX = 8
const COMMIT_VELOCITY_PX_PER_MS = 0.5
const COMMIT_TRAVEL_RATIO = 0.45
const DRAWER_MAX_WIDTH = 400
const DRAWER_VIEWPORT_RATIO = 0.78

export type DrawerGestureIntent = 'open' | 'close' | null

export type DrawerGestureAxis = 'pending' | 'horizontal' | 'vertical'

export interface DrawerGestureState {
  phase: 'idle' | 'tracking' | 'ignored'
  axis: DrawerGestureAxis
  open: boolean
  width: number
  offset: number
  startX: number
  startY: number
  startTime: number
  lastX: number
  lastTime: number
  intent: DrawerGestureIntent
}

export type DrawerGestureEvent =
  | { type: 'start'; x: number; y: number; t: number; open: boolean; width?: number }
  | { type: 'move'; x: number; y: number; t: number }
  | { type: 'end'; t: number }
  | { type: 'cancel' }

export const initialDrawerGesture: DrawerGestureState = {
  phase: 'idle',
  axis: 'pending',
  open: false,
  width: 0,
  offset: 0,
  startX: 0,
  startY: 0,
  startTime: 0,
  lastX: 0,
  lastTime: 0,
  intent: null,
}

export function drawerWidth(viewportWidth: number): number {
  return Math.min(viewportWidth * DRAWER_VIEWPORT_RATIO, DRAWER_MAX_WIDTH)
}

function viewportWidth(): number {
  return 'window' in globalThis ? window.innerWidth : 0
}

function baseOffset(open: boolean, width: number): number {
  return open ? width : 0
}

function clampOffset(offset: number, width: number): number {
  return Math.min(Math.max(offset, 0), width)
}

function settledState(state: DrawerGestureState, offset: number, intent: DrawerGestureIntent): DrawerGestureState {
  return { ...initialDrawerGesture, open: state.open, width: state.width, offset, intent }
}

export function drawerGestureReducer(state: DrawerGestureState, event: DrawerGestureEvent): DrawerGestureState {
  switch (event.type) {
    case 'start': {
      const width = event.width ?? drawerWidth(viewportWidth())
      return {
        ...initialDrawerGesture,
        phase: 'tracking',
        open: event.open,
        width,
        offset: baseOffset(event.open, width),
        startX: event.x,
        startY: event.y,
        startTime: event.t,
        lastX: event.x,
        lastTime: event.t,
      }
    }

    case 'move': {
      if (state.phase !== 'tracking') return state

      const dx = event.x - state.startX
      const dy = event.y - state.startY

      if (state.axis === 'pending') {
        if (Math.abs(dx) < AXIS_LOCK_PX && Math.abs(dy) < AXIS_LOCK_PX) return state
        if (Math.abs(dx) <= Math.abs(dy)) {
          return { ...state, phase: 'ignored', axis: 'vertical' }
        }
      }

      if (state.axis === 'vertical') return state

      return {
        ...state,
        axis: 'horizontal',
        offset: clampOffset(baseOffset(state.open, state.width) + dx, state.width),
        lastX: event.x,
        lastTime: event.t,
      }
    }

    case 'end': {
      if (state.phase !== 'tracking' || state.axis !== 'horizontal') {
        return settledState(state, baseOffset(state.open, state.width), null)
      }

      const elapsed = Math.max(event.t - state.startTime, 1)
      const velocity = (state.lastX - state.startX) / elapsed
      const velocityTowardOpen = state.open ? -velocity : velocity
      const travel = state.open ? state.width - state.offset : state.offset
      const commit = velocityTowardOpen > COMMIT_VELOCITY_PX_PER_MS || travel > state.width * COMMIT_TRAVEL_RATIO
      const intent: DrawerGestureIntent = commit ? (state.open ? 'close' : 'open') : null
      const offset = state.open
        ? (commit ? 0 : state.width)
        : (commit ? state.width : 0)

      return settledState(state, offset, intent)
    }

    case 'cancel':
      return settledState(state, baseOffset(state.open, state.width), null)
  }
}
