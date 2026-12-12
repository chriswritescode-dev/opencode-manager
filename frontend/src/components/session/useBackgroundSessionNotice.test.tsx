import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from '@testing-library/react'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { connectTestEventStream, renderHookWithProviders } from '@/test/render'
import { permissionAsked } from '@/test/fixtures/events'
import { useSessionAttentionStore } from '@/stores/sessionAttentionStore'
import { useSessionStatus } from '@/stores/sessionStatusStore'
import { useBackgroundSessionNotice } from './useBackgroundSessionNotice'
import type { FetchRoute } from '@/test/fetchFake'
import type { PermissionRequest } from '@opencode-manager/shared/opencode'

const routes: FetchRoute[] = [
  { method: 'GET', path: '/api/opencode/api/permission/request', respond: () => ({ json: { data: [] } }) },
  { method: 'GET', path: '/api/opencode/api/form', respond: () => ({ json: { data: [] } }) },
  { method: 'GET', path: '/api/opencode/api/shell', respond: () => ({ json: { data: [] } }) },
  { method: 'GET', path: '/api/opencode/api/session/active', respond: () => ({ json: { data: {} } }) },
]

const otherSession = { title: 'Other chat', path: '/repos/1/sessions/ses_other' }

function publishOtherSession(): void {
  useSessionAttentionStore.getState().publishLive({
    serverId: LOCAL_OPENCODE_SERVER_ID,
    unreadCount: 0,
    needsInputCount: 0,
    sessions: { ses_other: otherSession },
  })
}

function renderNotice(currentSessionId = 'ses_current') {
  return renderHookWithProviders(() => useBackgroundSessionNotice(currentSessionId), {
    events: true,
    fetchRoutes: routes,
  })
}

describe('useBackgroundSessionNotice', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows Done for four seconds when another root session finishes', () => {
    const { result } = renderNotice()

    act(() => {
      publishOtherSession()
      useSessionStatus.getState().setStatus('ses_other', { type: 'busy' })
    })
    expect(result.current).toBeNull()

    act(() => {
      useSessionStatus.getState().clearStatus('ses_other')
    })
    expect(result.current).toEqual({ kind: 'done', ...otherSession })

    act(() => {
      vi.advanceTimersByTime(3999)
    })
    expect(result.current?.kind).toBe('done')

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(result.current).toBeNull()
  })

  it('ignores the current session finishing', () => {
    const { result } = renderNotice()

    act(() => {
      publishOtherSession()
      useSessionStatus.getState().setStatus('ses_current', { type: 'busy' })
      useSessionStatus.getState().clearStatus('ses_current')
    })

    expect(result.current).toBeNull()
  })

  it('lets Needs input win over a Done notice', async () => {
    vi.useRealTimers()
    const { result, eventStream } = renderNotice()
    await connectTestEventStream(eventStream)
    act(() => {
      publishOtherSession()
      useSessionStatus.getState().setStatus('ses_other', { type: 'busy' })
    })
    act(() => {
      useSessionStatus.getState().clearStatus('ses_other')
    })
    expect(result.current?.kind).toBe('done')

    vi.useFakeTimers()
    const permission: PermissionRequest = {
      id: 'permission-2',
      sessionID: 'ses_other',
      action: 'bash',
      resources: ['npm test'],
      metadata: {},
    }
    act(() => eventStream?.message(permissionAsked(permission)))

    expect(result.current).toEqual({ kind: 'needs-input', ...otherSession })
  })

  it('shows Needs input for six seconds when another session requests permission', async () => {
    vi.useRealTimers()
    const { result, eventStream } = renderNotice()
    await connectTestEventStream(eventStream)
    act(() => publishOtherSession())
    vi.useFakeTimers()

    const permission: PermissionRequest = {
      id: 'permission-1',
      sessionID: 'ses_other',
      action: 'bash',
      resources: ['npm test'],
      metadata: {},
    }
    act(() => eventStream?.message(permissionAsked(permission)))

    expect(result.current).toEqual({ kind: 'needs-input', ...otherSession })

    act(() => {
      vi.advanceTimersByTime(5999)
    })
    expect(result.current?.kind).toBe('needs-input')

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(result.current).toBeNull()
  })
})
