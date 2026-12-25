import { describe, expect, it } from 'vitest'
import { act, waitFor } from '@testing-library/react'
import {
  LOCAL_OPENCODE_SERVER_ID,
  type OpenCodeServer,
  type OpenCodeServerStatus,
  type SessionPin,
} from '@opencode-manager/shared/schemas'
import type { SessionInfo } from '@opencode-manager/shared/opencode'
import type { OpenCodeProject } from '@/api/opencode'
import type { FetchRoute } from '@/test/fetchFake'
import { renderHookWithProviders } from '@/test/render'
import { appRoutes } from '@/test/fixtures/appRoutes'
import { makeOpenCodeServer, makeRepo, makeSession } from '@/test/fixtures/api'
import { attentionKey, useSessionAttentionStore } from '@/stores/sessionAttentionStore'
import { useSessionStatus } from '@/stores/sessionStatusStore'
import { SESSION_PINS_QUERY_KEY } from '@/hooks/useSessionPins'
import { useAllServerRecentSessions } from './useAllServerRecentSessions'

const repoA = makeRepo({ id: 1, name: 'Alpha', fullPath: '/repos/a', localPath: 'repos/a' })
const repoB = makeRepo({ id: 2, name: 'Beta', fullPath: '/repos/b', localPath: 'repos/b' })
const remoteProject: OpenCodeProject = {
  id: 'p_remote',
  canonical: '/remote/alpha',
  name: 'Remote Alpha',
  time: { created: 1, updated: 2, active: 0 },
  sandboxes: [],
}

function createSession(
  id: string,
  title: string,
  directory: string,
  updated: number,
  overrides: Partial<SessionInfo> = {},
): SessionInfo {
  return makeSession({
    id,
    title,
    location: { directory },
    time: { created: updated - 1000, updated },
    ...overrides,
  })
}

function makeStatus(serverId: string, connected: boolean): OpenCodeServerStatus {
  return { serverId, connected, version: null, error: null }
}

interface RenderRecentOptions {
  servers?: OpenCodeServer[]
  statuses?: OpenCodeServerStatus[]
  sessions?: SessionInfo[]
  remoteSessions?: Record<string, SessionInfo[]>
  pins?: SessionPin[]
  extraRoutes?: FetchRoute[]
  enabled?: boolean
  limit?: number
  includeIndicators?: boolean
  excludeKeys?: ReadonlySet<string>
  onRender?: () => void
}

function renderRecent(options: RenderRecentOptions) {
  const remoteRoutes: FetchRoute[] = Object.entries(options.remoteSessions ?? {}).map(
    ([serverId, sessions]) => ({
      method: 'GET',
      path: `/api/opencode/servers/${serverId}/api/session`,
      respond: () => ({ json: { data: sessions, cursor: {} } }),
    }),
  )

  return renderHookWithProviders(
    () => {
      options.onRender?.()
      return useAllServerRecentSessions({
        enabled: options.enabled,
        limit: options.limit,
        includeIndicators: options.includeIndicators,
        excludeKeys: options.excludeKeys,
      })
    },
    {
      events: true,
      fetchRoutes: [
        ...remoteRoutes,
        ...(options.extraRoutes ?? []),
        ...appRoutes({
          repos: [repoA, repoB],
          servers: options.servers ?? [],
          statuses: options.statuses ?? [],
          projects: [remoteProject],
          sessions: options.sessions ?? [],
          pins: options.pins ?? [],
        }),
      ],
    },
  )
}

describe('useAllServerRecentSessions', () => {
  it('returns no multiple-server state and makes no session requests without a connected remote server', async () => {
    const { result, fetchFake } = renderRecent({
      sessions: [createSession('local-1', 'Local session', '/repos/a', 1000)],
    })

    await waitFor(() => {
      expect(fetchFake.findRequests('GET', '/api/opencode-servers/status')).toHaveLength(1)
    })

    expect(result.current).toEqual({ hasMultipleServers: false, entries: [], isLoading: false })
    expect(fetchFake.findRequests('GET', '/api/opencode/api/session')).toHaveLength(0)
    expect(fetchFake.findRequests('GET', '/api/opencode/servers/:serverId/api/session')).toHaveLength(0)
    expect(fetchFake.findRequests('GET', '/api/opencode/api/project')).toHaveLength(0)
  })

  it('aggregates connected servers newest first and skips hidden, child, archived, disabled, and disconnected entries', async () => {
    useSessionAttentionStore.setState({
      ...useSessionAttentionStore.getState(),
      records: {
        [`${LOCAL_OPENCODE_SERVER_ID}:local-hidden`]: { hidden: true },
        'srv_alpha:remote-hidden': { hidden: true },
      },
    })

    const connected = makeOpenCodeServer({ id: 'srv_alpha', name: 'Alpha Remote' })
    const disconnected = makeOpenCodeServer({ id: 'srv_disc', name: 'Disconnected Remote' })
    const disabled = makeOpenCodeServer({
      id: 'srv_disabled',
      name: 'Disabled Remote',
      enabled: false,
    })

    const localSessions = [
      createSession('local-new', 'Local new', '/repos/a', 5000),
      createSession('local-old', 'Local old', '/repos/b', 3000),
      createSession('local-child', 'Local child', '/repos/a', 7000, { parentID: 'local-new' }),
      createSession('local-archived', 'Local archived', '/repos/a', 8000, {
        time: { created: 7900, updated: 8000, archived: true },
      }),
      createSession('local-hidden', 'Local hidden', '/repos/b', 9000),
    ]

    const remoteSessions = [
      createSession('remote-new', 'Remote new', remoteProject.canonical, 10000, {
        projectID: remoteProject.id,
      }),
      createSession('remote-old', 'Remote old', remoteProject.canonical, 6000, {
        projectID: remoteProject.id,
      }),
      createSession('remote-child', 'Remote child', remoteProject.canonical, 12000, {
        projectID: remoteProject.id,
        parentID: 'remote-new',
      }),
      createSession('remote-archived', 'Remote archived', remoteProject.canonical, 13000, {
        projectID: remoteProject.id,
        time: { created: 12900, updated: 13000, archived: true },
      }),
      createSession('remote-hidden', 'Remote hidden', remoteProject.canonical, 11000, {
        projectID: remoteProject.id,
      }),
    ]

    const pins: SessionPin[] = [
      { sessionId: 'local-new', directory: '/repos/a', serverId: LOCAL_OPENCODE_SERVER_ID, pinnedAt: 1 },
      { sessionId: 'remote-new', directory: remoteProject.canonical, serverId: 'srv_alpha', pinnedAt: 2 },
      { sessionId: 'local-old', directory: '/repos/b', serverId: 'srv_alpha', pinnedAt: 3 },
    ]

    const { result, fetchFake } = renderRecent({
      servers: [connected, disconnected, disabled],
      statuses: [
        makeStatus('srv_alpha', true),
        makeStatus('srv_disc', false),
        makeStatus('srv_disabled', true),
      ],
      sessions: localSessions,
      remoteSessions: { srv_alpha: remoteSessions },
      pins,
    })

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
      expect(result.current.entries.map((entry) => entry.session.id)).toEqual([
        'remote-new',
        'remote-old',
        'local-new',
        'local-old',
      ])
    })

    expect(result.current.hasMultipleServers).toBe(true)
    expect(fetchFake.findRequests('GET', '/api/opencode/servers/srv_disc/api/session')).toHaveLength(0)
    expect(fetchFake.findRequests('GET', '/api/opencode/servers/srv_disabled/api/session')).toHaveLength(0)

    const [remoteNew, remoteOld, localNew, localOld] = result.current.entries
    expect(remoteNew).toMatchObject({
      key: `srv_alpha:${remoteProject.canonical}:remote-new`,
      serverId: 'srv_alpha',
      serverName: 'Alpha Remote',
      projectName: 'Remote Alpha',
      path: '/servers/srv_alpha/sessions/remote-new',
      isPinned: true,
      repo: null,
      activityAt: 10000,
    })
    expect(remoteOld).toMatchObject({ isPinned: false, projectName: 'Remote Alpha' })
    expect(localNew).toMatchObject({
      key: `local:/repos/a:local-new`,
      serverId: LOCAL_OPENCODE_SERVER_ID,
      serverName: 'OC Manager',
      projectName: 'Alpha',
      path: '/repos/1/sessions/local-new',
      isPinned: true,
      activityAt: 5000,
    })
    expect(localNew.repo?.id).toBe(1)
    expect(localOld).toMatchObject({
      projectName: 'Beta',
      path: '/repos/2/sessions/local-old',
      isPinned: false,
    })
  })

  it('respects the limit option', async () => {
    const connected = makeOpenCodeServer({ id: 'srv_alpha', name: 'Alpha Remote' })
    const { result } = renderRecent({
      limit: 2,
      servers: [connected],
      statuses: [makeStatus('srv_alpha', true)],
      sessions: [
        createSession('local-new', 'Local new', '/repos/a', 5000),
        createSession('local-old', 'Local old', '/repos/b', 3000),
      ],
      remoteSessions: {
        srv_alpha: [
          createSession('remote-new', 'Remote new', remoteProject.canonical, 10000, {
            projectID: remoteProject.id,
          }),
        ],
      },
    })

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
      expect(result.current.entries.map((entry) => entry.session.id)).toEqual([
        'remote-new',
        'local-new',
      ])
    })
  })

  it('ignores unrelated status and attention updates and reacts to displayed session indicators', async () => {
    const connected = makeOpenCodeServer({ id: 'srv_alpha', name: 'Alpha Remote' })
    let renders = 0
    const { result } = renderRecent({
      servers: [connected],
      statuses: [makeStatus('srv_alpha', true)],
      sessions: [createSession('local-new', 'Local new', '/repos/a', 5000)],
      remoteSessions: {
        srv_alpha: [
          createSession('remote-new', 'Remote new', remoteProject.canonical, 10000, {
            projectID: remoteProject.id,
          }),
        ],
      },
      onRender: () => {
        renders += 1
      },
    })

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
      expect(result.current.entries).toHaveLength(2)
    })

    const entries = result.current.entries
    const rendersAfterLoad = renders

    act(() => {
      useSessionStatus.getState().setStatus('unrelated-session', { type: 'busy' })
    })
    expect(renders).toBe(rendersAfterLoad)
    expect(result.current.entries).toBe(entries)

    act(() => {
      useSessionAttentionStore.getState().publishLive({
        serverId: null,
        unreadCount: 1,
        needsInputCount: 0,
        sessions: {},
      })
    })
    expect(renders).toBe(rendersAfterLoad)
    expect(result.current.entries).toBe(entries)

    act(() => {
      useSessionAttentionStore.getState().markViewed('srv_alpha', 'unrelated-session', 20000)
    })
    expect(renders).toBe(rendersAfterLoad)
    expect(result.current.entries).toBe(entries)

    act(() => {
      useSessionStatus.getState().setStatus('local-new', { type: 'busy' })
    })
    await waitFor(() => {
      expect(
        result.current.entries.find((entry) => entry.session.id === 'local-new')?.running,
      ).toBe(true)
    })
    const afterStatus = result.current.entries
    expect(afterStatus).not.toBe(entries)
    expect(renders).toBeGreaterThan(rendersAfterLoad)

    act(() => {
      useSessionAttentionStore.getState().setUnread(LOCAL_OPENCODE_SERVER_ID, 'local-new', true)
    })
    await waitFor(() => {
      expect(
        result.current.entries.find((entry) => entry.session.id === 'local-new')?.unread,
      ).toBe(true)
    })
    expect(result.current.entries).not.toBe(afterStatus)
  })

  it('selects the top newest sessions across servers with stable tie-breaking', async () => {
    const connected = makeOpenCodeServer({ id: 'srv_alpha', name: 'Alpha Remote' })
    const { result } = renderRecent({
      limit: 3,
      servers: [connected],
      statuses: [makeStatus('srv_alpha', true)],
      sessions: [
        createSession('local-old', 'Local old', '/repos/a', 100),
        createSession('local-tie', 'Local tie', '/repos/b', 300),
        createSession('local-new', 'Local new', '/repos/a', 500),
      ],
      remoteSessions: {
        srv_alpha: [
          createSession('remote-tie', 'Remote tie', remoteProject.canonical, 300, {
            projectID: remoteProject.id,
          }),
          createSession('remote-mid', 'Remote mid', remoteProject.canonical, 400, {
            projectID: remoteProject.id,
          }),
          createSession('remote-old', 'Remote old', remoteProject.canonical, 50, {
            projectID: remoteProject.id,
          }),
        ],
      },
    })

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
      expect(result.current.entries.map((entry) => entry.session.id)).toEqual([
        'local-new',
        'remote-mid',
        'local-tie',
      ])
    })
  })

  it('excludes matching sessions before applying the limit and backfills with the next most recent', async () => {
    const connected = makeOpenCodeServer({ id: 'srv_alpha', name: 'Alpha Remote' })
    const { result } = renderRecent({
      limit: 3,
      servers: [connected],
      statuses: [makeStatus('srv_alpha', true)],
      excludeKeys: new Set([
        attentionKey(LOCAL_OPENCODE_SERVER_ID, 'local-new'),
        attentionKey('srv_alpha', 'remote-new'),
      ]),
      sessions: [
        createSession('local-new', 'Local new', '/repos/a', 5000),
        createSession('local-mid', 'Local mid', '/repos/b', 3000),
        createSession('local-old', 'Local old', '/repos/a', 1000),
      ],
      remoteSessions: {
        srv_alpha: [
          createSession('remote-new', 'Remote new', remoteProject.canonical, 10000, {
            projectID: remoteProject.id,
          }),
          createSession('remote-mid', 'Remote mid', remoteProject.canonical, 4000, {
            projectID: remoteProject.id,
          }),
          createSession('remote-old', 'Remote old', remoteProject.canonical, 2000, {
            projectID: remoteProject.id,
          }),
        ],
      },
    })

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
      expect(result.current.entries.map((entry) => entry.session.id)).toEqual([
        'remote-mid',
        'local-mid',
        'remote-old',
      ])
    })
  })

  it('returns no entries for limit zero', async () => {
    const connected = makeOpenCodeServer({ id: 'srv_alpha', name: 'Alpha Remote' })
    const { result } = renderRecent({
      limit: 0,
      servers: [connected],
      statuses: [makeStatus('srv_alpha', true)],
      sessions: [createSession('local-new', 'Local new', '/repos/a', 5000)],
      remoteSessions: { srv_alpha: [] },
    })

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
    })
    expect(result.current.entries).toEqual([])
  })

  it('resolves remote sessions without a matching project id by directory prefix', async () => {
    const connected = makeOpenCodeServer({ id: 'srv_alpha', name: 'Alpha Remote' })
    const { result } = renderRecent({
      servers: [connected],
      statuses: [makeStatus('srv_alpha', true)],
      remoteSessions: {
        srv_alpha: [
          createSession(
            'remote-nested',
            'Remote nested',
            `${remoteProject.canonical}/packages/web`,
            10000,
            { projectID: 'global' },
          ),
        ],
      },
    })

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
      expect(result.current.entries).toHaveLength(1)
    })
    expect(result.current.entries[0]).toMatchObject({
      projectName: 'Remote Alpha',
      key: `srv_alpha:${remoteProject.canonical}/packages/web:remote-nested`,
    })
  })

  it('skips indicator work when includeIndicators is false until re-enabled', async () => {
    const connected = makeOpenCodeServer({ id: 'srv_alpha', name: 'Alpha Remote' })
    const options: RenderRecentOptions = {
      servers: [connected],
      statuses: [makeStatus('srv_alpha', true)],
      sessions: [createSession('local-new', 'Local new', '/repos/a', 5000)],
      remoteSessions: {
        srv_alpha: [
          createSession('remote-new', 'Remote new', remoteProject.canonical, 10000, {
            projectID: remoteProject.id,
          }),
        ],
      },
      includeIndicators: false,
    }
    const { result, rerender, queryClient } = renderRecent(options)

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
      expect(result.current.entries).toHaveLength(2)
    })
    const hiddenEntries = result.current.entries
    expect(
      hiddenEntries.every(
        (entry) => !entry.running && !entry.needsInput && !entry.unread && !entry.isPinned,
      ),
    ).toBe(true)

    act(() => {
      useSessionStatus.getState().setStatus('local-new', { type: 'busy' })
      useSessionAttentionStore.getState().setUnread(LOCAL_OPENCODE_SERVER_ID, 'local-new', true)
      queryClient.setQueryData(SESSION_PINS_QUERY_KEY, [
        {
          sessionId: 'local-new',
          directory: '/repos/a',
          serverId: LOCAL_OPENCODE_SERVER_ID,
          pinnedAt: 1,
        },
      ])
    })
    expect(result.current.entries).toBe(hiddenEntries)
    expect(result.current.entries).toHaveLength(2)
    expect(
      result.current.entries.every(
        (entry) => !entry.running && !entry.needsInput && !entry.unread && !entry.isPinned,
      ),
    ).toBe(true)

    options.includeIndicators = true
    rerender()

    await waitFor(() => {
      const local = result.current.entries.find((entry) => entry.session.id === 'local-new')
      expect(local).toMatchObject({ running: true, unread: true, isPinned: true })
    })
  })
})
