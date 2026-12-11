import type { OpenCodeServerStatus } from '@opencode-manager/shared/schemas'

export const SERVER_SWITCH_TIMEOUT_MS = 8000
export const SERVER_STATUS_GRACE_MS = 2000
export const SERVER_SWITCH_FAILED_NOTICE = "Couldn't switch servers. Showing the previous server."

export type ServerStatusLabel = 'Connected' | 'Connecting…' | 'Unreachable' | 'Sign-in failed'

export function serverStatusLabel(
  status: OpenCodeServerStatus | undefined,
  graceElapsed: number,
): ServerStatusLabel {
  if (status === undefined) return 'Connecting…'
  if (status.connected) return 'Connected'
  if (status.error !== null && /401|unauthori[sz]ed/i.test(status.error)) return 'Sign-in failed'
  if (graceElapsed < SERVER_STATUS_GRACE_MS) return 'Connected'
  return 'Unreachable'
}

export type ServerSwitchState =
  | { status: 'idle' }
  | { status: 'switching'; from: string; to: string; startedAt: number }
  | { status: 'reverted'; from: string; to: string; notice: string }

export type ServerSwitchEvent =
  | { type: 'select'; from: string; to: string; now: number }
  | { type: 'loaded' }
  | { type: 'failed' }
  | { type: 'tick'; now: number }
  | { type: 'dismiss' }

export const initialServerSwitchState: ServerSwitchState = { status: 'idle' }

function revert(state: { from: string; to: string }): ServerSwitchState {
  return {
    status: 'reverted',
    from: state.from,
    to: state.to,
    notice: SERVER_SWITCH_FAILED_NOTICE,
  }
}

export function serverSwitchReducer(
  state: ServerSwitchState,
  event: ServerSwitchEvent,
): ServerSwitchState {
  switch (event.type) {
    case 'select':
      if (state.status === 'switching') return { ...state, to: event.to }
      return { status: 'switching', from: event.from, to: event.to, startedAt: event.now }
    case 'loaded':
      return state.status === 'switching' ? { status: 'idle' } : state
    case 'failed':
      return state.status === 'switching' ? revert(state) : state
    case 'tick':
      if (state.status === 'switching' && event.now - state.startedAt >= SERVER_SWITCH_TIMEOUT_MS) {
        return revert(state)
      }
      return state
    case 'dismiss':
      return state.status === 'reverted' ? { status: 'idle' } : state
  }
}
