import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { DraftProjectStack } from './DraftProjectStack'
import { writeDefaultProject, writeNewSessionDefault } from './newSessionDefault'
import type { DraftProject } from './draftProjects'
import { renderWithProviders } from '@/test/render'
import { installNavigationRequest, installWindowSize } from '@/test/browserFakes'
import { makeHealthResponse, makeRepo, makeSession } from '@/test/fixtures/api'
import type { FetchRoute } from '@/test/fetchFake'

const projects: DraftProject[] = [
  { key: '1', name: 'Alpha', directory: '/work/alpha', updatedAt: Date.now() },
  { key: '2', name: 'Beta', directory: '/work/beta', updatedAt: Date.now() - 60_000 },
]

const homeRoutes: FetchRoute[] = [
  { method: 'GET', path: '/api/repos', respond: () => ({ json: [] }) },
  { method: 'GET', path: '/api/opencode-servers', respond: () => ({ json: { servers: [] } }) },
  { method: 'GET', path: '/api/opencode-servers/status', respond: () => ({ json: { statuses: [] } }) },
  { method: 'GET', path: '/api/opencode/api/session', respond: () => ({ json: { data: [], cursor: {} } }) },
  { method: 'GET', path: '/api/opencode/api/project', respond: () => ({ json: [] }) },
  { method: 'GET', path: '/api/opencode/api/session/active', respond: () => ({ json: { data: {} } }) },
  { method: 'GET', path: '/api/opencode/api/permission/request', respond: () => ({ json: { data: [] } }) },
  { method: 'GET', path: '/api/opencode/api/form', respond: () => ({ json: { data: [] } }) },
  { method: 'GET', path: '/api/opencode/api/shell', respond: () => ({ json: { data: [] } }) },
  { method: 'GET', path: '/api/schedules/all/runs/unread', respond: () => ({ json: { runs: [], total: 0, failed: 0 } }) },
  { method: 'GET', path: '/api/health', respond: () => ({ json: makeHealthResponse() }) },
  { method: 'POST', path: '/api/repos/git-status-batch', respond: () => ({ json: {} }) },
]

const filesRoute: FetchRoute = {
  method: 'GET',
  path: '/api/files',
  respond: () => ({
    json: {
      name: 'beta',
      path: '/work/beta',
      isDirectory: true,
      size: 0,
      lastModified: '2026-01-01T00:00:00.000Z',
      children: [],
    },
  }),
}

const draftProjectRoutes: FetchRoute[] = [
  {
    method: 'GET',
    path: '/api/repos',
    respond: () => ({
      json: [
        makeRepo({ id: 1, name: 'Alpha', fullPath: '/work/alpha', lastAccessedAt: 50 }),
        makeRepo({ id: 2, name: 'Beta', fullPath: '/work/beta', lastAccessedAt: 100 }),
      ],
    }),
  },
  {
    method: 'GET',
    path: '/api/opencode/api/session',
    respond: () => ({
      json: {
        data: [
          makeSession({
            id: 'ses_beta',
            location: { directory: '/work/beta' },
            time: { created: 1, updated: 100 },
          }),
        ],
        cursor: {},
      },
    }),
  },
  ...homeRoutes,
]

describe('DraftProjectStack', () => {
  it('lists recent projects and reports the chosen one', () => {
    const onSelect = vi.fn()
    renderWithProviders(
      <DraftProjectStack
        projects={projects}
        selectedKey="1"
        collapsed={false}
        onSelect={onSelect}
        onOpenPicker={() => {}}
      />,
      { auth: false },
    )

    expect(screen.getByTestId('draft-project-stack')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Alpha/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /Beta/ })).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(screen.getByRole('button', { name: /Beta/ }))
    expect(onSelect).toHaveBeenCalledWith('2')
  })

  it('opens the project picker from the All Projects row', () => {
    const onOpenPicker = vi.fn()
    renderWithProviders(
      <DraftProjectStack
        projects={projects}
        selectedKey="1"
        collapsed={false}
        onSelect={() => {}}
        onOpenPicker={onOpenPicker}
      />,
      { auth: false },
    )

    fireEvent.click(screen.getByRole('button', { name: /All Projects/ }))
    expect(onOpenPicker).toHaveBeenCalledTimes(1)
  })

  it('offers Choose Folder when no project is known', () => {
    const onOpenPicker = vi.fn()
    renderWithProviders(
      <DraftProjectStack
        projects={[]}
        selectedKey={null}
        collapsed={false}
        onSelect={() => {}}
        onOpenPicker={onOpenPicker}
      />,
      { auth: false },
    )

    fireEvent.click(screen.getByRole('button', { name: /Choose Folder/ }))
    expect(onOpenPicker).toHaveBeenCalledTimes(1)
  })

  it('collapses to a single chip for the selected project', () => {
    renderWithProviders(
      <DraftProjectStack
        projects={projects}
        selectedKey="2"
        collapsed
        onSelect={() => {}}
        onOpenPicker={() => {}}
      />,
      { auth: false },
    )

    expect(screen.getByTestId('draft-project-chip')).toHaveTextContent('Beta')
    expect(screen.queryByTestId('draft-project-stack')).not.toBeInTheDocument()
  })
})

describe('HomeRoute', () => {
  it('shows the new-session draft on phones', async () => {
    installNavigationRequest()
    installWindowSize(500)
    const { HomeRoute } = await import('@/App')
    renderWithProviders(<HomeRoute />, {
      route: '/',
      serverId: LOCAL_OPENCODE_SERVER_ID,
      fetchRoutes: homeRoutes,
    })

    expect(await screen.findByTestId('new-session-draft')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'New session' })).toBeInTheDocument()
  }, 20000)

  it('keeps the repositories page on desktop', async () => {
    installNavigationRequest()
    installWindowSize(1024)
    const { HomeRoute } = await import('@/App')
    renderWithProviders(<HomeRoute />, {
      route: '/',
      events: true,
      serverId: LOCAL_OPENCODE_SERVER_ID,
      fetchRoutes: homeRoutes,
    })

    expect(await screen.findByAltText('OpenCode Manager')).toBeInTheDocument()
    expect(screen.queryByTestId('new-session-draft')).not.toBeInTheDocument()
  }, 20000)

  it('switches the draft project from the project sheet', async () => {
    installNavigationRequest()
    installWindowSize(500)
    const { HomeRoute } = await import('@/App')
    renderWithProviders(<HomeRoute />, {
      route: '/',
      events: true,
      tts: true,
      serverId: LOCAL_OPENCODE_SERVER_ID,
      fetchRoutes: draftProjectRoutes,
      fetchFallback: () => ({ json: { data: [] } }),
    })

    expect(await screen.findByTestId('new-session-draft')).toBeInTheDocument()
    expect(await screen.findByText('Beta', { selector: 'p' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /All Projects/ }))
    fireEvent.click(await screen.findByRole('option', { name: /Alpha/ }))

    await waitFor(() => expect(screen.getByText('Alpha', { selector: 'p' })).toBeInTheDocument())
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByPlaceholderText('Send a message...')).toHaveFocus())
  }, 20000)

  it('returns focus to the opener when the project sheet is dismissed', async () => {
    installNavigationRequest()
    installWindowSize(500)
    const { HomeRoute } = await import('@/App')
    renderWithProviders(<HomeRoute />, {
      route: '/',
      events: true,
      tts: true,
      serverId: LOCAL_OPENCODE_SERVER_ID,
      fetchRoutes: draftProjectRoutes,
      fetchFallback: () => ({ json: { data: [] } }),
    })

    expect(await screen.findByTestId('new-session-draft')).toBeInTheDocument()
    const prompt = await screen.findByPlaceholderText('Send a message...')

    const opener = screen.getByRole('button', { name: /All Projects/ })
    opener.focus()
    fireEvent.click(opener)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(opener).toHaveFocus())
    expect(prompt).not.toHaveFocus()
  }, 20000)

  it('ranks the owning repo for a local worktree session by project ID', async () => {
    installNavigationRequest()
    installWindowSize(500)
    const { HomeRoute } = await import('@/App')
    renderWithProviders(<HomeRoute />, {
      route: '/',
      events: true,
      tts: true,
      serverId: LOCAL_OPENCODE_SERVER_ID,
      fetchRoutes: [
        {
          method: 'GET',
          path: '/api/opencode/api/session',
          respond: () => ({
            json: {
              data: [
                makeSession({
                  id: 'ses_worktree',
                  projectID: 'proj_alpha',
                  location: { directory: '/work/worktrees/alpha-feat' },
                  time: { created: 1, updated: 200 },
                }),
                makeSession({
                  id: 'ses_beta',
                  projectID: 'proj_beta',
                  location: { directory: '/work/beta' },
                  time: { created: 1, updated: 100 },
                }),
              ],
              cursor: {},
            },
          }),
        },
        {
          method: 'GET',
          path: '/api/opencode/api/project',
          respond: () => ({
            json: [
              {
                id: 'proj_alpha',
                name: 'Alpha',
                canonical: '/work/alpha',
                time: { created: 1, updated: 1 },
                sandboxes: [],
              },
            ],
          }),
        },
        ...draftProjectRoutes,
      ],
      fetchFallback: () => ({ json: { data: [] } }),
    })

    expect(await screen.findByTestId('new-session-draft')).toBeInTheDocument()
    const recent = await screen.findByRole('group', { name: 'Recent projects' })
    await waitFor(() => {
      const names = within(recent)
        .getAllByRole('button')
        .map((button) => button.textContent)
      expect(names[0]).toContain('Alpha')
      expect(names[1]).toContain('Beta')
    })
    expect(within(recent).getByRole('button', { name: /Alpha/ })).toHaveAttribute('aria-pressed', 'true')
  }, 20000)

  it('opens the project tools sheet from the phone draft header', async () => {
    installNavigationRequest()
    installWindowSize(500)
    const { HomeRoute } = await import('@/App')
    renderWithProviders(<HomeRoute />, {
      route: '/',
      events: true,
      tts: true,
      serverId: LOCAL_OPENCODE_SERVER_ID,
      fetchRoutes: [...draftProjectRoutes, filesRoute],
      fetchFallback: () => ({ json: { data: [] } }),
    })

    expect(await screen.findByTestId('new-session-draft')).toBeInTheDocument()

    fireEvent.click(await screen.findByRole('button', { name: 'Project tools: Beta' }))

    const sheet = await screen.findByRole('dialog', { name: 'Project tools: Beta' })
    expect(within(sheet).getByRole('button', { name: /Files/ })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: /Git/ })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: /Terminal/ })).toBeInTheDocument()

    fireEvent.click(within(sheet).getByRole('button', { name: /Files/ }))

    expect(await screen.findByTestId('file-browser-sheet')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: 'Workspace tools' })).not.toBeInTheDocument(),
    )
  }, 20000)

  it('preselects the stored default project', async () => {
    installNavigationRequest()
    installWindowSize(500)
    writeNewSessionDefault('default-directory')
    writeDefaultProject(LOCAL_OPENCODE_SERVER_ID, '/work/alpha')
    const { HomeRoute } = await import('@/App')
    renderWithProviders(<HomeRoute />, {
      route: '/',
      events: true,
      tts: true,
      serverId: LOCAL_OPENCODE_SERVER_ID,
      fetchRoutes: draftProjectRoutes,
      fetchFallback: () => ({ json: { data: [] } }),
    })

    expect(await screen.findByTestId('new-session-draft')).toBeInTheDocument()
    expect(await screen.findByText('Alpha', { selector: 'p' })).toBeInTheDocument()
  }, 20000)
})
