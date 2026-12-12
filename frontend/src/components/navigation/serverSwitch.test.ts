import { describe, expect, it } from 'vitest'
import type { OpenCodeServerStatus } from '@opencode-manager/shared/schemas'
import {
  SERVER_SWITCH_FAILED_NOTICE,
  SERVER_SWITCH_TIMEOUT_MS,
  initialServerSwitchState,
  serverStatusLabel,
  serverSwitchReducer,
} from './serverSwitch'

function status(overrides: Partial<OpenCodeServerStatus> = {}): OpenCodeServerStatus {
  return { serverId: 'srv_remote', connected: true, version: null, error: null, ...overrides }
}

describe('serverStatusLabel', () => {
  const cases: Array<[string, OpenCodeServerStatus | undefined, number, string]> = [
    ['an unknown status is connecting', undefined, 5000, 'Connecting…'],
    ['a connected server is connected', status(), 5000, 'Connected'],
    ['a disconnected server keeps the grace label', status({ connected: false }), 1999, 'Connected'],
    ['a disconnected server turns unreachable after the grace', status({ connected: false }), 2000, 'Unreachable'],
    ['a 401 is a sign-in failure', status({ connected: false, error: '401 Unauthorized' }), 5000, 'Sign-in failed'],
    ['an unauthorised spelling is a sign-in failure', status({ connected: false, error: 'Unauthorised' }), 5000, 'Sign-in failed'],
  ]

  for (const [name, input, graceElapsed, expected] of cases) {
    it(name, () => {
      expect(serverStatusLabel(input, graceElapsed)).toBe(expected)
    })
  }
})

describe('serverSwitchReducer', () => {
  it('switches from idle and returns to idle when the target loads', () => {
    const switching = serverSwitchReducer(initialServerSwitchState, {
      type: 'select',
      from: 'local',
      to: 'srv_alpha',
      now: 100,
    })

    expect(switching).toEqual({ status: 'switching', from: 'local', to: 'srv_alpha', startedAt: 100 })
    expect(serverSwitchReducer(switching, { type: 'loaded' })).toEqual({ status: 'idle' })
  })

  it('keeps one switch in flight and preserves the original source', () => {
    const first = serverSwitchReducer(initialServerSwitchState, {
      type: 'select',
      from: 'local',
      to: 'srv_alpha',
      now: 100,
    })
    const second = serverSwitchReducer(first, {
      type: 'select',
      from: 'srv_alpha',
      to: 'srv_beta',
      now: 400,
    })

    expect(second).toEqual({ status: 'switching', from: 'local', to: 'srv_beta', startedAt: 100 })
  })

  it('reverts at the timeout with a notice', () => {
    const switching = serverSwitchReducer(initialServerSwitchState, {
      type: 'select',
      from: 'local',
      to: 'srv_alpha',
      now: 100,
    })

    expect(serverSwitchReducer(switching, { type: 'tick', now: 100 + SERVER_SWITCH_TIMEOUT_MS - 1 })).toEqual(switching)
    expect(serverSwitchReducer(switching, { type: 'tick', now: 100 + SERVER_SWITCH_TIMEOUT_MS })).toEqual({
      status: 'reverted',
      from: 'local',
      to: 'srv_alpha',
      notice: SERVER_SWITCH_FAILED_NOTICE,
    })
  })

  it('reverts on failure with a notice and dismisses back to idle', () => {
    const switching = serverSwitchReducer(initialServerSwitchState, {
      type: 'select',
      from: 'local',
      to: 'srv_alpha',
      now: 100,
    })
    const reverted = serverSwitchReducer(switching, { type: 'failed' })

    expect(reverted).toEqual({
      status: 'reverted',
      from: 'local',
      to: 'srv_alpha',
      notice: SERVER_SWITCH_FAILED_NOTICE,
    })
    expect(serverSwitchReducer(reverted, { type: 'dismiss' })).toEqual({ status: 'idle' })
  })
})
