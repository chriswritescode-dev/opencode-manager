export type DictationPhase = 'idle' | 'pressing' | 'holding' | 'locked' | 'done' | 'cancelled'

export type DictationAction = 'none' | 'start' | 'lock' | 'send' | 'cancel' | 'insert'

export interface DictationGestureState {
  phase: DictationPhase
  startX: number
  startY: number
  startedAt: number
  moved: boolean
}

export type DictationGestureEvent =
  | { type: 'press', x: number, y: number, at: number }
  | { type: 'move', x: number, y: number }
  | { type: 'release', x: number, y: number, at: number }
  | { type: 'lock' }
  | { type: 'stop' }
  | { type: 'cancel' }
  | { type: 'reset' }

export interface DictationGestureResult {
  state: DictationGestureState
  action: DictationAction
}

export const HOLD_THRESHOLD_MS = 250
export const MOVE_SLOP_PX = 8
export const LOCK_RISE_PX = 40
export const CANCEL_SLIDE_PX = 60

export const initialDictationGesture: DictationGestureState = {
  phase: 'idle',
  startX: 0,
  startY: 0,
  startedAt: 0,
  moved: false,
}

function unchanged(state: DictationGestureState): DictationGestureResult {
  return { state, action: 'none' }
}

function isActive(phase: DictationPhase): boolean {
  return phase === 'pressing' || phase === 'holding' || phase === 'locked'
}

export function dictationGesture(
  state: DictationGestureState,
  event: DictationGestureEvent,
): DictationGestureResult {
  switch (event.type) {
    case 'press':
      return {
        state: { phase: 'pressing', startX: event.x, startY: event.y, startedAt: event.at, moved: false },
        action: 'start',
      }
    case 'move': {
      if (state.phase !== 'pressing' && state.phase !== 'holding') return unchanged(state)
      const dx = event.x - state.startX
      const dy = event.y - state.startY
      if (dx <= -CANCEL_SLIDE_PX) {
        return { state: { ...state, phase: 'cancelled' }, action: 'cancel' }
      }
      if (dy <= -LOCK_RISE_PX) {
        return { state: { ...state, phase: 'locked' }, action: 'lock' }
      }
      const moved = state.moved || Math.abs(dx) > MOVE_SLOP_PX || Math.abs(dy) > MOVE_SLOP_PX
      return { state: { ...state, moved, phase: moved ? 'holding' : 'pressing' }, action: 'none' }
    }
    case 'release': {
      if (state.phase !== 'pressing' && state.phase !== 'holding') return unchanged(state)
      const dx = event.x - state.startX
      const dy = event.y - state.startY
      if (dx <= -CANCEL_SLIDE_PX) {
        return { state: { ...state, phase: 'cancelled' }, action: 'cancel' }
      }
      if (dy <= -LOCK_RISE_PX) {
        return { state: { ...state, phase: 'locked' }, action: 'lock' }
      }
      const tapped = !state.moved && event.at - state.startedAt < HOLD_THRESHOLD_MS
      if (tapped) {
        return { state: { ...state, phase: 'locked' }, action: 'lock' }
      }
      return { state: { ...state, phase: 'done' }, action: 'send' }
    }
    case 'lock':
      if (!isActive(state.phase)) return unchanged(state)
      return { state: { ...state, phase: 'locked' }, action: 'lock' }
    case 'stop':
      if (!isActive(state.phase)) return unchanged(state)
      return { state: { ...state, phase: 'done' }, action: 'insert' }
    case 'cancel':
      if (!isActive(state.phase)) return unchanged(state)
      return { state: { ...state, phase: 'cancelled' }, action: 'cancel' }
    case 'reset':
      return { state: initialDictationGesture, action: 'none' }
  }
}
