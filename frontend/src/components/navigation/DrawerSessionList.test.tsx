import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { SessionInfo } from '@opencode-manager/shared/opencode'
import type { OpenCodeServer, OpenCodeServerStatus, SessionPin } from '@opencode-manager/shared/schemas'
import type { FetchRoute } from '@/test/fetchFake'
import { renderWithProviders, connectTestEventStream } from '@/test/render'
import { LocationCatcher } from '@/test/test-components'
import { appRoutes } from '@/test/fixtures/appRoutes'
import { permissionAsked } from '@/test/fixtures/events'
import { makeOpenCodeServer, makeRepo, makeSession } from '@/test/fixtures/api'
import { readStoredValue } from '@/lib/persistentStorage'
import {
  SESSION_ATTENTION_STORAGE_KEY,
  parseAttention,
  useSessionAttentionStore,
} from '@/stores/sessionAttentionStore'
import { useSessionStatus } from '@/stores/sessionStatusStore'
import { useSidebarServerStore } from '@/stores/sidebarServerStore'
import type { OpenCodeProject } from '@/api/opencode'
import { LOCAL_SERVER_LABEL } from './LinkedServersNav'
import { DrawerSessionList } from './DrawerSessionList'



const repoA = makeRepo({ id: 1, name: 'Alpha', fullPath: '/repos/a', localPath: 'repos/a' })
const repoB = makeRepo({ id: 2, name: 'Beta', fullPath: '/repos/b', localPath: 'repos/b' })
const remoteServer = makeOpenCodeServer({ id: 'srv_remote', name: 'Remote' })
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

const sessions = [
  createSession('s-old', 'Older beta session', '/repos/b', 4000),
  createSession('s-new', 'Alpha newest session', '/repos/a', 5000),
  createSession('s-child', 'Child session', '/repos/a', 6000, { parentID: 's-new' }),
  createSession('s-archived', 'Archived session', '/repos/a', 7000, {
    time: { created: 6900, updated: 7000, archived: true },
  }),
  createSession('s-hidden', 'Hidden session', '/repos/b', 8000),
  createSession('s-pinned', 'Pinned session', '/repos/b', 1000),
]

const pins: SessionPin[] = [
  { sessionId: 's-pinned', directory: '/repos/b', pinnedAt: 50, serverId: LOCAL_OPENCODE_SERVER_ID },
]

const mutationRoutes: FetchRoute[] = [
  {
    method: 'PATCH',
    path: '/api/opencode/api/session/:sessionId',
    respond: () => ({ status: 204 }),
  },
  {
    method: 'PATCH',
    path: '/api/opencode/servers/:serverId/api/session/:sessionId',
    respond: () => ({ status: 204 }),
  },
  { method: 'DELETE', path: '/api/opencode/api/session/:sessionId', respond: () => ({ status: 204 }) },
  {
    method: 'DELETE',
    path: '/api/opencode/servers/:serverId/api/session/:sessionId',
    respond: () => ({ status: 204 }),
  },
]

interface RenderDrawerOptions {
  route?: string
  sessions?: SessionInfo[]
  pins?: SessionPin[]
  remote?: boolean
  search?: string
  isSearching?: boolean
  extraRoutes?: FetchRoute[]
  scrollable?: boolean
  projects?: OpenCodeProject[]
  servers?: OpenCodeServer[]
  statuses?: OpenCodeServerStatus[]
}

function renderDrawer({ route = '/?mobileTab=drawer', sessions: seed = sessions, pins: seedPins = pins, remote = false, search = '', isSearching = false, extraRoutes = [], scrollable = false, projects: seedProjects = [remoteProject], servers: seedServers, statuses: seedStatuses = [] }: RenderDrawerOptions = {}) {
  if (remote) useSidebarServerStore.setState({ serverId: remoteServer.id })
  const capturedPathname = { current: '' }
  const capturedSearch = { current: '' }
  const user = userEvent.setup()

  const list = <DrawerSessionList search={search} isSearching={isSearching} />
  const result = renderWithProviders(
    <>
      {scrollable ? (
        <div data-testid="drawer-scroller" style={{ overflowY: 'auto' }}>
          {list}
        </div>
      ) : (
        list
      )}
      <LocationCatcher capturedPathname={capturedPathname} capturedSearch={capturedSearch} />
    </>,
    {
      route,
      events: true,
      fetchRoutes: [
        ...mutationRoutes,
        ...extraRoutes,
        ...appRoutes({
          repos: remote ? [] : [repoA, repoB],
          servers: seedServers ?? (remote ? [remoteServer] : []),
          statuses: seedStatuses,
          projects: seedProjects,
          sessions: seed,
          pins: seedPins,
        }),
      ],
    },
  )

  return { ...result, user, capturedPathname, capturedSearch }
}

function listedRows(regionName: string): HTMLElement[] {
  return within(screen.getByRole('region', { name: regionName }))
    .getAllByRole('button')
    .filter((button) => !button.hasAttribute('aria-haspopup'))
}

function recentsRows(): HTMLElement[] {
  return listedRows('Recents')
}

function pinnedRows(): HTMLElement[] {
  return listedRows('Pinned')
}

function sessionRow(title: string): HTMLElement {
  const node = screen.getByText(title).closest('button')
  if (!node) throw new Error(`No session row for ${title}`)
  return node
}

describe('DrawerSessionList', () => {
  it('lists root sessions newest first and drops child, archived and hidden sessions', async () => {
    useSessionAttentionStore.setState({
      ...useSessionAttentionStore.getState(),
      records: { [`${LOCAL_OPENCODE_SERVER_ID}:s-hidden`]: { hidden: true } },
    })
    renderDrawer()

    await screen.findByText('Alpha newest session')

    const titles = recentsRows().map((row) => row.textContent ?? '')
    expect(titles[0]).toContain('Alpha newest session')
    expect(titles[1]).toContain('Older beta session')
    expect(within(sessionRow('Alpha newest session')).getByText('A')).toBeInTheDocument()
    expect(within(sessionRow('Alpha newest session')).getByText('Alpha')).toBeInTheDocument()
    expect(within(sessionRow('Older beta session')).getByText('Beta')).toBeInTheDocument()
    expect(screen.queryByText('Child session')).not.toBeInTheDocument()
    expect(screen.queryByText('Archived session')).not.toBeInTheDocument()
    expect(screen.queryByText('Hidden session')).not.toBeInTheDocument()
  })

  it('puts the Assistant row first under Pinned with pinned sessions after it', async () => {
    renderDrawer()

    await screen.findByText('Pinned session')

    const rows = pinnedRows()
    expect(rows[0].textContent).toContain('Assistant')
    expect(rows[1].textContent).toContain('Pinned session')
    expect(within(recentsRows()[0]).queryByText('Pinned session')).not.toBeInTheDocument()
  })

  it('hides the Assistant row on a linked server', async () => {
    const remoteSession = createSession('s-remote', 'Remote session', remoteProject.canonical, 9000, {
      projectID: remoteProject.id,
    })
    renderDrawer({ remote: true, sessions: [remoteSession], pins: [] })

    await screen.findByText('Remote session')

    expect(screen.queryByRole('button', { name: /Assistant/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Pinned' })).not.toBeInTheDocument()
    expect(within(sessionRow('Remote session')).getByText('Remote Alpha')).toBeInTheDocument()
  })

  it('resolves a remote worktree session by projectID over a home-folder project', async () => {
    const globalProject: OpenCodeProject = {
      id: 'global',
      canonical: '/home/chris',
      time: { created: 1, updated: 2, active: 0 },
      sandboxes: [],
    }
    const remoteSession = createSession(
      's-remote-worktree',
      'Remote worktree session',
      '/home/chris/.local/share/opencode/worktree/p_remote/wt-1',
      9000,
      { projectID: remoteProject.id },
    )
    renderDrawer({
      remote: true,
      sessions: [remoteSession],
      pins: [],
      projects: [globalProject, remoteProject],
    })

    await screen.findByText('Remote worktree session')

    expect(within(sessionRow('Remote worktree session')).getByText('Remote Alpha')).toBeInTheDocument()
    expect(within(sessionRow('Remote worktree session')).queryByText('chris')).not.toBeInTheDocument()
  })

  it('resolves an archived remote worktree session by projectID over a home-folder project', async () => {
    const globalProject: OpenCodeProject = {
      id: 'global',
      canonical: '/home/chris',
      time: { created: 1, updated: 2, active: 0 },
      sandboxes: [],
    }
    const archivedSession = createSession(
      's-remote-archived',
      'Remote archived worktree session',
      '/home/chris/.local/share/opencode/worktree/p_remote/wt-1',
      9000,
      {
        projectID: remoteProject.id,
        time: { created: 8000, updated: 9000, archived: true },
      },
    )
    renderDrawer({
      remote: true,
      sessions: [archivedSession],
      pins: [],
      projects: [globalProject, remoteProject],
    })

    await screen.findByText('Archived')
    await userEvent.click(screen.getByRole('button', { name: 'Archived' }))
    expect(await screen.findByText('Remote archived worktree session')).toBeInTheDocument()

    const titleNode = screen.getByText('Remote archived worktree session')
    const row = titleNode.parentElement
    if (!row) throw new Error('No archived session row')
    expect(within(row).getByText('Remote Alpha')).toBeInTheDocument()
    expect(within(row).queryByText('chris')).not.toBeInTheDocument()
  })

  it('resolves a local worktree session by projectID through local OpenCode projects', async () => {
    const localProject: OpenCodeProject = {
      id: 'local_alpha',
      canonical: '/repos/a',
      time: { created: 1, updated: 2, active: 0 },
      sandboxes: [],
    }
    const worktreeSession = createSession(
      's-local-worktree',
      'Local worktree session',
      '/home/chris/.local/share/opencode/worktree/local_alpha/wt-1',
      9000,
      { projectID: localProject.id },
    )
    renderDrawer({
      sessions: [worktreeSession],
      pins: [],
      projects: [localProject],
    })

    await screen.findByText('Local worktree session')

    expect(within(sessionRow('Local worktree session')).getByText('Alpha')).toBeInTheDocument()
  })

  it('renders an archived local worktree session under its owner repo when projectID is unmatched', async () => {
    const worktreeDirectory = '/worktrees/alpha-wt-1'
    const worktreeSibling = {
      ...repoA,
      id: -1,
      fullPath: worktreeDirectory,
      localPath: 'alpha-wt-1',
      sourcePath: worktreeDirectory,
      currentBranch: 'feature',
      worktreeSource: 'opencode' as const,
    }
    const archivedWorktreeSession = createSession(
      's-local-archived-worktree',
      'Local archived worktree session',
      worktreeDirectory,
      9000,
      {
        projectID: 'p_unmapped',
        time: { created: 8000, updated: 9000, archived: true },
      },
    )
    const { user } = renderDrawer({
      sessions: [archivedWorktreeSession],
      pins: [],
      projects: [],
      extraRoutes: [
        { method: 'GET', path: '/api/repos/1/siblings', respond: () => ({ json: [worktreeSibling] }) },
        { method: 'GET', path: '/api/repos/2/siblings', respond: () => ({ json: [] }) },
      ],
    })

    await user.click(await screen.findByRole('button', { name: 'Archived' }))
    expect(await screen.findByText('Local archived worktree session')).toBeInTheDocument()

    const titleNode = screen.getByText('Local archived worktree session')
    const row = titleNode.parentElement
    if (!row) throw new Error('No archived session row')
    expect(within(row).getByText('Alpha')).toBeInTheDocument()
  })

  it('prefers needs-input over running and running over unread', async () => {
    useSessionStatus.setState({
      ...useSessionStatus.getState(),
      statuses: new Map([['s-old', { type: 'busy' }]]),
    })
    useSessionAttentionStore.setState({
      ...useSessionAttentionStore.getState(),
      records: {
        [`${LOCAL_OPENCODE_SERVER_ID}:s-new`]: { manualUnread: true },
        [`${LOCAL_OPENCODE_SERVER_ID}:s-old`]: { manualUnread: true },
        [`${LOCAL_OPENCODE_SERVER_ID}:s-pinned`]: { manualUnread: true },
      },
    })
    const { eventStream } = renderDrawer()
    await connectTestEventStream(eventStream)

    await act(async () => {
      eventStream?.message(
        permissionAsked(
          { id: 'perm-1', sessionID: 's-new', action: 'shell', resources: ['ls'], metadata: {} },
          { directory: '/repos/a' },
        ),
      )
    })

    await waitFor(() => {
      expect(
        within(sessionRow('Alpha newest session')).getByRole('img', { name: 'Needs input' }),
      ).toBeInTheDocument()
    })
    expect(within(sessionRow('Older beta session')).getByRole('img', { name: 'Running' })).toBeInTheDocument()
    expect(within(sessionRow('Pinned session')).getByRole('img', { name: 'Unread' })).toBeInTheDocument()
  })

  it('archives a session through the row context menu', async () => {
    const { user, fetchFake } = renderDrawer()
    await screen.findByText('Alpha newest session')

    fireEvent.contextMenu(sessionRow('Alpha newest session'))
    await user.click(await screen.findByRole('menuitem', { name: 'Archive' }))

    await waitFor(() => {
      expect(fetchFake.lastRequest('PATCH', '/api/opencode/api/session/s-new')?.body).toEqual({
        archived: true,
      })
    })
  })

  it('hides a session from the list and persists the choice', async () => {
    const { user } = renderDrawer()
    await screen.findByText('Alpha newest session')

    fireEvent.contextMenu(sessionRow('Alpha newest session'))
    await user.click(await screen.findByRole('menuitem', { name: 'Hide' }))

    await waitFor(() => expect(screen.queryByText('Alpha newest session')).not.toBeInTheDocument())
    expect(
      parseAttention(readStoredValue(SESSION_ATTENTION_STORAGE_KEY)).records[
        `${LOCAL_OPENCODE_SERVER_ID}:s-new`
      ]?.hidden,
    ).toBe(true)
  })

  it('finds a hidden session through search and offers to unhide it', async () => {
    useSessionAttentionStore.setState({
      ...useSessionAttentionStore.getState(),
      records: { [`${LOCAL_OPENCODE_SERVER_ID}:s-hidden`]: { hidden: true } },
    })
    const initial = renderDrawer()
    await screen.findByText('Alpha newest session')
    expect(screen.queryByText('Hidden session')).not.toBeInTheDocument()
    initial.unmount()

    const { user } = renderDrawer({ search: 'Hidden', isSearching: true })
    await screen.findByText('Hidden session')

    fireEvent.contextMenu(sessionRow('Hidden session'))
    await user.click(await screen.findByRole('menuitem', { name: 'Unhide' }))

    await waitFor(() => {
      expect(
        parseAttention(readStoredValue(SESSION_ATTENTION_STORAGE_KEY)).records[
          `${LOCAL_OPENCODE_SERVER_ID}:s-hidden`
        ]?.hidden,
      ).toBe(false)
    })
  })

  it('navigates to the session path and closes the drawer when a row is tapped', async () => {
    const { user, capturedPathname, capturedSearch } = renderDrawer()
    await screen.findByText('Alpha newest session')

    await user.click(sessionRow('Alpha newest session'))

    await waitFor(() => expect(capturedPathname.current).toBe('/repos/1/sessions/s-new'))
    expect(capturedSearch.current).toBe('')
  })

  it('lists only archived sessions and unarchives through the archived view', async () => {
    const { user, fetchFake } = renderDrawer()
    await screen.findByText('Alpha newest session')

    await user.click(screen.getByRole('button', { name: 'Archived' }))

    expect(await screen.findByText('Archived session')).toBeInTheDocument()
    expect(screen.queryByText('Alpha newest session')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Unarchive' }))

    await waitFor(() => {
      expect(fetchFake.lastRequest('PATCH', '/api/opencode/api/session/s-archived')?.body).toEqual({
        archived: false,
      })
    })
  })

  it('deletes a linked-server row through that server endpoint', async () => {
    const remoteSession = createSession('s-remote', 'Remote delete session', remoteProject.canonical, 9000, {
      projectID: remoteProject.id,
    })
    const { user, fetchFake } = renderDrawer({ remote: true, route: '/', sessions: [remoteSession], pins: [] })
    await screen.findByText('Remote delete session')

    fireEvent.contextMenu(sessionRow('Remote delete session'))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => {
      expect(
        fetchFake.lastRequest('DELETE', '/api/opencode/servers/srv_remote/api/session/s-remote'),
      ).toBeDefined()
    })
    expect(fetchFake.findRequests('DELETE', '/api/opencode/api/session/s-remote')).toHaveLength(0)
  })

  it('deletes a local row through the local endpoint', async () => {
    const { user, fetchFake } = renderDrawer()
    await screen.findByText('Alpha newest session')

    fireEvent.contextMenu(sessionRow('Alpha newest session'))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => {
      expect(fetchFake.lastRequest('DELETE', '/api/opencode/api/session/s-new')).toBeDefined()
    })
  })

  it('reveals peek timestamps on a rightward drag and springs back on release', async () => {
    renderDrawer()
    await screen.findByText('Alpha newest session')

    const row = sessionRow('Alpha newest session')

    fireEvent.pointerDown(row, { clientX: 40, clientY: 200, pointerId: 1, button: 0 })
    fireEvent.pointerMove(row, { clientX: 80, clientY: 202, pointerId: 1 })

    expect(row.style.transform).toBe('translateX(40px)')

    fireEvent.pointerUp(row, { clientX: 80, clientY: 202, pointerId: 1 })

    expect(row.style.transform).toBe('')
  })

  it('auto-loads the next page when scrolling near the bottom instead of using a manual button', async () => {
    const firstPage = [createSession('s-page-1', 'First page session', '/repos/a', 5000)]
    const secondPage = createSession('s-page-2', 'Second page session', '/repos/a', 4000)
    const pagedRoutes: FetchRoute[] = [
      {
        method: 'GET',
        path: '/api/opencode/api/session',
        respond: (request) => {
          if (request.searchParams.get('cursor') === 'page-2') {
            return { json: { data: [secondPage], cursor: {} } }
          }
          return { json: { data: firstPage, cursor: { next: 'page-2' } } }
        },
      },
    ]
    renderDrawer({ sessions: firstPage, pins: [], scrollable: true, extraRoutes: pagedRoutes })

    await screen.findByText('First page session')
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
    expect(screen.queryByText('Second page session')).not.toBeInTheDocument()

    const scroller = screen.getByTestId('drawer-scroller')
    Object.defineProperty(scroller, 'scrollHeight', { value: 1000, configurable: true })
    Object.defineProperty(scroller, 'clientHeight', { value: 400, configurable: true })
    Object.defineProperty(scroller, 'scrollTop', { value: 600, configurable: true })

    await act(async () => {
      fireEvent.scroll(scroller)
    })

    expect(await screen.findByText('Second page session')).toBeInTheDocument()
  })

  it('shows pinned sessions on a linked server without the Assistant row', async () => {
    const remoteSession = createSession('s-remote-pinned', 'Remote pinned session', remoteProject.canonical, 9000, {
      projectID: remoteProject.id,
    })
    renderDrawer({
      remote: true,
      sessions: [remoteSession],
      pins: [
        {
          sessionId: 's-remote-pinned',
          directory: remoteProject.canonical,
          pinnedAt: 50,
          serverId: remoteServer.id,
        },
      ],
    })

    const pinned = within(await screen.findByRole('region', { name: 'Pinned' }))
    expect(await pinned.findByText('Remote pinned session')).toBeInTheDocument()
    expect(pinned.queryByText('Assistant')).not.toBeInTheDocument()
  })

  it('merges recent-across-servers entries into Recents with server labels and no duplicates', async () => {
    useSessionAttentionStore.setState({
      ...useSessionAttentionStore.getState(),
      records: { [`${LOCAL_OPENCODE_SERVER_ID}:s-hidden`]: { hidden: true } },
    })
    const connectedStatus: OpenCodeServerStatus = {
      serverId: remoteServer.id,
      connected: true,
      version: null,
      error: null,
    }
    const remoteSession = createSession('s-remote-new', 'Remote newest session', remoteProject.canonical, 9000, {
      projectID: remoteProject.id,
    })
    const remoteRoutes: FetchRoute[] = [
      {
        method: 'GET',
        path: `/api/opencode/servers/${remoteServer.id}/api/session`,
        respond: () => ({ json: { data: [remoteSession], cursor: {} } }),
      },
    ]
    const { user, capturedPathname } = renderDrawer({
      servers: [remoteServer],
      statuses: [connectedStatus],
      extraRoutes: remoteRoutes,
    })

    await screen.findByText('Remote newest session')

    expect(screen.queryByRole('region', { name: 'Recent across servers' })).not.toBeInTheDocument()
    expect(screen.queryByText('Recent across servers')).not.toBeInTheDocument()

    const pinnedRowsList = pinnedRows()
    expect(pinnedRowsList[0].textContent).toContain('Assistant')
    expect(pinnedRowsList[1].textContent).toContain('Pinned session')

    const rows = await waitFor(() => {
      const current = recentsRows()
      expect(current).toHaveLength(3)
      return current
    })
    expect(rows.map((row) => row.textContent ?? '')).toEqual([
      expect.stringContaining('Remote newest session'),
      expect.stringContaining('Alpha newest session'),
      expect.stringContaining('Older beta session'),
    ])
    expect(rows.some((row) => row.textContent?.includes('Pinned session'))).toBe(false)
    expect(rows.some((row) => row.textContent?.includes('Hidden session'))).toBe(false)
    expect(new Set(rows.map((row) => row.textContent)).size).toBe(3)

    expect(within(rows[0]).getByText('Remote Alpha')).toHaveClass('text-highlight')
    expect(within(rows[0]).getByText('· Remote')).toHaveClass('text-muted-foreground')
    expect(within(rows[1]).getByText('Alpha')).toHaveClass('text-highlight')
    expect(within(rows[1]).getByText(`· ${LOCAL_SERVER_LABEL}`)).toHaveClass('text-muted-foreground')
    expect(within(rows[2]).getByText('Beta')).toHaveClass('text-highlight')
    expect(within(rows[2]).getByText(`· ${LOCAL_SERVER_LABEL}`)).toHaveClass('text-muted-foreground')

    await user.click(within(rows[0]).getByText('Remote newest session').closest('button')!)
    await waitFor(() =>
      expect(capturedPathname.current).toBe('/servers/srv_remote/sessions/s-remote-new'),
    )
  })

  it('keeps older local sessions below the cross-server cap without duplicates', async () => {
    const connectedStatus: OpenCodeServerStatus = {
      serverId: remoteServer.id,
      connected: true,
      version: null,
      error: null,
    }
    const remoteSessions = [
      createSession('s-remote-1', 'Remote one', remoteProject.canonical, 30000, {
        projectID: remoteProject.id,
      }),
      createSession('s-remote-2', 'Remote two', remoteProject.canonical, 29000, {
        projectID: remoteProject.id,
      }),
      createSession('s-remote-3', 'Remote three', remoteProject.canonical, 28000, {
        projectID: remoteProject.id,
      }),
    ]
    const localSessions = Array.from({ length: 10 }, (_, index) =>
      createSession(
        `s-local-${index + 1}`,
        `Local session ${index + 1}`,
        index % 2 === 0 ? '/repos/a' : '/repos/b',
        27000 - index * 1000,
      ),
    )
    const remoteRoutes: FetchRoute[] = [
      {
        method: 'GET',
        path: `/api/opencode/servers/${remoteServer.id}/api/session`,
        respond: () => ({ json: { data: remoteSessions, cursor: {} } }),
      },
    ]
    renderDrawer({
      sessions: localSessions,
      pins: [],
      servers: [remoteServer],
      statuses: [connectedStatus],
      extraRoutes: remoteRoutes,
    })

    await screen.findByText('Remote one')
    const rows = await waitFor(() => {
      const current = recentsRows()
      expect(current).toHaveLength(13)
      return current
    })
    const titles = rows.map((row) => row.textContent ?? '')
    expect(titles).toEqual([
      expect.stringContaining('Remote one'),
      expect.stringContaining('Remote two'),
      expect.stringContaining('Remote three'),
      ...Array.from({ length: 10 }, (_, index) =>
        expect.stringContaining(`Local session ${index + 1}`),
      ),
    ])
    expect(new Set(titles).size).toBe(13)

    for (const row of rows.slice(0, 3)) {
      expect(within(row).getByText('Remote Alpha')).toHaveClass('text-highlight')
      expect(within(row).getByText('· Remote')).toHaveClass('text-muted-foreground')
    }
    for (const row of rows.slice(3)) {
      expect(within(row).getByText(`· ${LOCAL_SERVER_LABEL}`)).toHaveClass('text-muted-foreground')
    }
  })

  it('omits server labels from Recents when no remote server is connected', async () => {
    renderDrawer({
      servers: [remoteServer],
      statuses: [{ serverId: remoteServer.id, connected: false, version: null, error: null }],
    })

    await screen.findByText('Alpha newest session')
    expect(screen.queryByRole('region', { name: 'Recent across servers' })).not.toBeInTheDocument()
    expect(screen.queryByText('Recent across servers')).not.toBeInTheDocument()
    for (const row of recentsRows()) {
      expect(row.textContent).not.toContain(`· ${LOCAL_SERVER_LABEL}`)
      expect(within(row).queryByText(`· ${LOCAL_SERVER_LABEL}`)).not.toBeInTheDocument()
    }
  })
})
