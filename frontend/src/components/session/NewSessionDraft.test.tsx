import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { DraftProjectStack } from './DraftProjectStack'
import type { DraftProject } from './draftProjects'
import { renderWithProviders } from '@/test/render'
import { installNavigationRequest, installWindowSize } from '@/test/browserFakes'
import { makeHealthResponse } from '@/test/fixtures/api'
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
  { method: 'GET', path: '/api/opencode/api/session/active', respond: () => ({ json: { data: {} } }) },
  { method: 'GET', path: '/api/opencode/api/permission/request', respond: () => ({ json: { data: [] } }) },
  { method: 'GET', path: '/api/opencode/api/form', respond: () => ({ json: { data: [] } }) },
  { method: 'GET', path: '/api/opencode/api/shell', respond: () => ({ json: { data: [] } }) },
  { method: 'GET', path: '/api/schedules/all/runs/unread', respond: () => ({ json: { runs: [], total: 0, failed: 0 } }) },
  { method: 'GET', path: '/api/health', respond: () => ({ json: makeHealthResponse() }) },
  { method: 'POST', path: '/api/repos/git-status-batch', respond: () => ({ json: {} }) },
]

describe('DraftProjectStack', () => {
  it('lists recent projects and reports the chosen one', () => {
    const onSelect = vi.fn()
    renderWithProviders(
      <DraftProjectStack projects={projects} selectedKey="1" collapsed={false} onSelect={onSelect} />,
      { auth: false },
    )

    expect(screen.getByTestId('draft-project-stack')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Alpha/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /Beta/ })).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(screen.getByRole('button', { name: /Beta/ }))
    expect(onSelect).toHaveBeenCalledWith('2')
  })

  it('collapses to a single chip for the selected project', () => {
    renderWithProviders(
      <DraftProjectStack projects={projects} selectedKey="2" collapsed onSelect={() => {}} />,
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
})
