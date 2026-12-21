import { act, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { makeSession } from '@/test/fixtures/api'
import { createTestQueryClient, renderHookWithProviders } from '@/test/render'
import type { FetchRoute } from '@/test/fetchFake'
import { attentionKey, parseAttention, useSessionAttentionStore } from '@/stores/sessionAttentionStore'
import { useSessionLifecycleActions } from './useSessionLifecycleActions'

const hookProviders = {
  auth: false,
  theme: false,
  tts: false,
} as const

const PINS_PATH = '/api/session-pins'
const SESSION_ID = 'ses_1'
const DIRECTORY = '/workspace/demo'

const session = makeSession({
  id: SESSION_ID,
  title: 'Lifecycle session',
  location: { directory: DIRECTORY },
  time: { created: 1, updated: 100 },
})

type PinFixture = { sessionId: string; directory: string; pinnedAt: number; serverId?: string }

function pinsRoute(pins: PinFixture[] = []): FetchRoute[] {
  return [
    {
      method: 'GET',
      path: PINS_PATH,
      respond: () => ({
        json: { pins: pins.map((pin) => ({ ...pin, serverId: pin.serverId ?? LOCAL_OPENCODE_SERVER_ID })) },
      }),
    },
    { method: 'PUT', path: PINS_PATH, respond: (request) => ({ json: { pins: request.body ? [request.body] : [] } }) },
    { method: 'PATCH', path: '/api/opencode/api/session/:sessionId', respond: () => ({ status: 204 }) },
    { method: 'DELETE', path: '/api/opencode/api/session/:sessionId', respond: () => ({ status: 204 }) },
    {
      method: 'DELETE',
      path: '/api/opencode/servers/:serverId/api/session/:sessionId',
      respond: () => ({ status: 204 }),
    },
  ]
}

function resetAttention() {
  useSessionAttentionStore.setState({
    version: 1,
    baselines: {},
    records: {},
    live: { serverId: null, unreadCount: 0, needsInputCount: 0, sessions: {} },
  })
}

describe('useSessionLifecycleActions', () => {
  beforeEach(() => {
    resetAttention()
    localStorage.clear()
  })

  it('archives through session.update and invalidates session caches', async () => {
    const queryClient = createTestQueryClient()
    queryClient.setQueryData(['opencode', 'sessions', DIRECTORY, {}], { pages: [], pageParams: [] })
    queryClient.setQueryData(['opencode', 'session', SESSION_ID, DIRECTORY], session)

    const { result, fetchFake } = renderHookWithProviders(
      () => useSessionLifecycleActions(session, LOCAL_OPENCODE_SERVER_ID),
      { ...hookProviders, queryClient, fetchRoutes: pinsRoute() },
    )

    await act(async () => {
      await result.current.toggleArchived()
    })

    await waitFor(() => {
      expect(fetchFake.lastRequest('PATCH', `/api/opencode/api/session/${SESSION_ID}`)?.body).toEqual({
        archived: true,
      })
    })
    expect(queryClient.getQueryState(['opencode', 'sessions', DIRECTORY, {}])?.isInvalidated).toBe(true)
    expect(queryClient.getQueryState(['opencode', 'session', SESSION_ID, DIRECTORY])?.isInvalidated).toBe(true)
  })

  it('allows pinning root sessions on both local and remote servers, but not child sessions', () => {
    const local = renderHookWithProviders(
      () => useSessionLifecycleActions(session, LOCAL_OPENCODE_SERVER_ID),
      { ...hookProviders, fetchRoutes: pinsRoute() },
    )
    const remote = renderHookWithProviders(
      () => useSessionLifecycleActions(session, 'srv_remote'),
      { ...hookProviders, fetchRoutes: pinsRoute() },
    )
    const child = renderHookWithProviders(
      () => useSessionLifecycleActions({ ...session, parentID: 'ses_parent' }, LOCAL_OPENCODE_SERVER_ID),
      { ...hookProviders, fetchRoutes: pinsRoute() },
    )

    expect(local.result.current.canPin).toBe(true)
    expect(remote.result.current.canPin).toBe(true)
    expect(child.result.current.canPin).toBe(false)
  })

  it('pins a remote session with its serverId and isolates pinned state by server', async () => {
    const remotePin = {
      sessionId: SESSION_ID,
      directory: DIRECTORY,
      pinnedAt: 1,
      serverId: 'srv_remote',
    }
    const local = renderHookWithProviders(
      () => useSessionLifecycleActions(session, LOCAL_OPENCODE_SERVER_ID),
      { ...hookProviders, fetchRoutes: pinsRoute([remotePin]) },
    )
    const remote = renderHookWithProviders(
      () => useSessionLifecycleActions(session, 'srv_remote'),
      { ...hookProviders, fetchRoutes: pinsRoute([remotePin]) },
    )

    await waitFor(() => expect(local.fetchFake.findRequests('GET', PINS_PATH)).toHaveLength(1))
    await waitFor(() => expect(remote.result.current.isPinned).toBe(true))
    expect(local.result.current.isPinned).toBe(false)

    const unpinned = renderHookWithProviders(
      () => useSessionLifecycleActions(session, 'srv_remote'),
      { ...hookProviders, fetchRoutes: pinsRoute() },
    )

    act(() => unpinned.result.current.togglePin())

    await waitFor(() => {
      expect(unpinned.fetchFake.lastRequest('PUT', PINS_PATH)?.body).toEqual({
        sessionId: SESSION_ID,
        directory: DIRECTORY,
        serverId: 'srv_remote',
        pinned: true,
      })
    })
  })

  it('toggles unread, mute and hide through the attention store', () => {
    const { result } = renderHookWithProviders(
      () => useSessionLifecycleActions(session, LOCAL_OPENCODE_SERVER_ID),
      { ...hookProviders, fetchRoutes: pinsRoute() },
    )
    const key = attentionKey(LOCAL_OPENCODE_SERVER_ID, SESSION_ID)

    act(() => result.current.toggleUnread())
    expect(result.current.isUnread).toBe(true)
    expect(useSessionAttentionStore.getState().records[key]?.manualUnread).toBe(true)

    act(() => result.current.toggleMuted())
    expect(result.current.isMuted).toBe(true)
    expect(result.current.isUnread).toBe(false)

    act(() => result.current.toggleHidden())
    expect(result.current.isHidden).toBe(true)

    act(() => result.current.toggleUnread())
    expect(result.current.isUnread).toBe(false)

    const stored = localStorage.getItem('oc:session-attention:v1')
    expect(parseAttention(stored).records[key]?.manualUnread).toBe(false)
  })

  it('pins a session through the pins API', async () => {
    const { result, fetchFake } = renderHookWithProviders(
      () => useSessionLifecycleActions(session, LOCAL_OPENCODE_SERVER_ID),
      { ...hookProviders, fetchRoutes: pinsRoute() },
    )

    act(() => result.current.togglePin())

    await waitFor(() => {
      expect(fetchFake.lastRequest('PUT', PINS_PATH)?.body).toEqual({
        sessionId: SESSION_ID,
        directory: DIRECTORY,
        serverId: LOCAL_OPENCODE_SERVER_ID,
        pinned: true,
      })
    })
  })

  it('removes a session through the delete API', async () => {
    const { result, fetchFake } = renderHookWithProviders(
      () => useSessionLifecycleActions(session, LOCAL_OPENCODE_SERVER_ID),
      { ...hookProviders, fetchRoutes: pinsRoute() },
    )

    await act(async () => {
      await result.current.remove()
    })

    await waitFor(() => {
      expect(fetchFake.findRequests('DELETE', `/api/opencode/api/session/${SESSION_ID}`)).toHaveLength(1)
    })
  })

  it('removes a session through the provided server instead of the route server', async () => {
    const { result, fetchFake } = renderHookWithProviders(
      () => useSessionLifecycleActions(session, 'srv_remote'),
      { ...hookProviders, fetchRoutes: pinsRoute() },
    )

    await act(async () => {
      await result.current.remove()
    })

    await waitFor(() => {
      expect(
        fetchFake.findRequests('DELETE', `/api/opencode/servers/srv_remote/api/session/${SESSION_ID}`),
      ).toHaveLength(1)
    })
    expect(fetchFake.findRequests('DELETE', `/api/opencode/api/session/${SESSION_ID}`)).toHaveLength(0)
  })

  it('reports manual unread from stored attention records', () => {
    useSessionAttentionStore.getState().setUnread(LOCAL_OPENCODE_SERVER_ID, SESSION_ID, true)
    const { result } = renderHookWithProviders(
      () => useSessionLifecycleActions(session, LOCAL_OPENCODE_SERVER_ID),
      { ...hookProviders, fetchRoutes: pinsRoute() },
    )
    expect(result.current.isUnread).toBe(true)
  })
})
