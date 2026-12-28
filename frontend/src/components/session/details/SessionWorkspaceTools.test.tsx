import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLocation } from 'react-router-dom'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { renderWithProviders } from '@/test/render'
import { appRoutes } from '@/test/fixtures/appRoutes'
import { makeRepo, makeSession } from '@/test/fixtures/api'
import type { FetchRoute } from '@/test/fetchFake'
import { useDialogParam } from '@/hooks/useDialogParam'
import { ServerSchedulesDialog } from '@/components/schedules/ServerSchedulesDialog'
import { SessionWorkspaceTools } from './SessionWorkspaceTools'

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="panel-search">{location.search}</div>
}

function panelSearch(): URLSearchParams {
  return new URLSearchParams(screen.getByTestId('panel-search')?.textContent ?? '')
}

function gitStatusRoute(): FetchRoute {
  return {
    method: 'GET',
    path: '/api/repos/42/git/status',
    respond: () => ({
      json: {
        branch: 'main',
        ahead: 0,
        behind: 0,
        files: [{ path: 'src/a.ts', status: 'modified', staged: false }],
        hasChanges: true,
        operation: null,
      },
    }),
  }
}

function renderLocal(onClose = vi.fn()) {
  const result = renderWithProviders(
    <>
      <SessionWorkspaceTools onClose={onClose} />
      <LocationProbe />
    </>,
    {
      route: '/repos/42/sessions/ses_1',
      theme: false,
      toaster: false,
      fetchRoutes: [
        gitStatusRoute(),
        ...appRoutes({
          repos: [makeRepo({ id: 42, fullPath: '/repo', name: 'repo' })],
          sessions: [makeSession({ id: 'ses_1', location: { directory: '/repo' } })],
        }),
      ],
      fetchFallback: () => ({ json: {} }),
    },
  )
  return { ...result, onClose }
}

function LinkedSchedulesHarness({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useDialogParam('serverSchedules')
  return (
    <>
      <SessionWorkspaceTools onClose={onClose} />
      <ServerSchedulesDialog
        open={open}
        onOpenChange={setOpen}
        target={{ serverId: 'srv_kitchen', directory: '/home/me/app' }}
      />
      <LocationProbe />
    </>
  )
}

function renderLinked(onClose = vi.fn()) {
  const result = renderWithProviders(<LinkedSchedulesHarness onClose={onClose} />, {
    route: '/servers/srv_kitchen/sessions/ses_remote',
    theme: false,
    toaster: false,
    fetchRoutes: [
      { method: 'GET', path: '/api/schedules/all', respond: () => ({ json: { jobs: [] } }) },
      {
        method: 'GET',
        path: '/api/opencode/servers/:serverId/api/agent',
        respond: () => ({ json: { data: [] } }),
      },
      ...appRoutes(),
    ],
    fetchFallback: () => ({ json: {} }),
  })
  return { ...result, onClose }
}

describe('SessionWorkspaceTools', () => {
  it('shows nine local session tiles and expands Repo Settings to five items', async () => {
    const user = userEvent.setup()
    renderLocal()

    const tools = screen.getByRole('group', { name: 'Workspace tools' })
    expect(
      within(tools).getAllByRole('button').map((button) => button.textContent?.trim()),
    ).toEqual([
      'Files',
      'Git',
      'Terminal',
      'Walkthrough',
      'Preview',
      'Multi-Runs',
      'Schedules',
      'Session usage',
      'Repo Settings',
    ])

    await user.click(within(tools).getByRole('button', { name: 'Repo Settings' }))

    const settings = screen.getByRole('group', { name: 'Repository settings' })
    expect(
      within(settings).getAllByRole('button').map((button) => button.textContent?.trim()),
    ).toEqual(['MCP', 'Skills', 'Secrets & Variables', 'Actions', 'Reset Permissions'])
  })

  it('shows the dirty-file count on the Git tile', async () => {
    renderLocal()

    const git = screen.getByRole('button', { name: /Git/ })
    expect(await within(git).findByText('1')).toBeInTheDocument()
  })

  it('closes the sheet and opens Source Control from the Git tile', async () => {
    const user = userEvent.setup()
    const { onClose } = renderLocal()

    await user.click(screen.getByRole('button', { name: /Git/ }))

    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(panelSearch().get('dialog')).toBe('sourceControl'))
  })

  it('renders local workspace tools from an explicit repo pathname off the repo route', async () => {
    const user = userEvent.setup()
    renderWithProviders(
      <SessionWorkspaceTools pathname="/repos/7" serverId={LOCAL_OPENCODE_SERVER_ID} repoId={7} />,
      {
        route: '/',
        theme: false,
        toaster: false,
        fetchRoutes: appRoutes({ repos: [makeRepo({ id: 7, fullPath: '/work/beta' })] }),
        fetchFallback: () => ({ json: {} }),
      },
    )

    const tools = screen.getByRole('group', { name: 'Workspace tools' })
    expect(
      within(tools).getAllByRole('button').map((button) => button.textContent?.trim()),
    ).toEqual(['Files', 'Git', 'Terminal', 'Preview', 'Schedules', 'Repo Settings'])

    await user.click(within(tools).getByRole('button', { name: 'Repo Settings' }))

    const settings = screen.getByRole('group', { name: 'Repository settings' })
    expect(
      within(settings).getAllByRole('button').map((button) => button.textContent?.trim()),
    ).toEqual(['MCP', 'Skills', 'Secrets', 'Actions', 'Reset Permissions'])
  })

  it('shows the Files tile and hides the other manager-only tiles on a linked session', async () => {
    const user = userEvent.setup()
    const { onClose } = renderLinked()

    const tools = screen.getByRole('group', { name: 'Workspace tools' })
    expect(
      within(tools).getAllByRole('button').map((button) => button.textContent?.trim()),
    ).toEqual(['Files', 'Git', 'Terminal', 'Multi-Runs', 'Schedules', 'Session usage', 'Repo Settings'])

    for (const hidden of ['Preview', 'Walkthrough', 'Actions', 'Reset Permissions']) {
      expect(screen.queryByRole('button', { name: hidden })).not.toBeInTheDocument()
    }

    await user.click(within(tools).getByRole('button', { name: 'Files' }))

    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(panelSearch().get('dialog')).toBe('files'))

    await user.click(within(tools).getByRole('button', { name: 'Repo Settings' }))

    const settings = screen.getByRole('group', { name: 'Repository settings' })
    expect(
      within(settings).getAllByRole('button').map((button) => button.textContent?.trim()),
    ).toEqual(['MCP', 'Skills'])
  })

  it('opens the server schedules dialog from a linked session', async () => {
    const user = userEvent.setup()
    const { onClose } = renderLinked()

    await user.click(screen.getByRole('button', { name: 'Schedules' }))

    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(panelSearch().get('dialog')).toBe('serverSchedules'))
    const dialog = await screen.findByRole('dialog', { name: 'Schedules' })
    expect(within(dialog).getByText('/home/me/app')).toBeInTheDocument()
  })

  it('closes the sheet and opens the Session usage dialog from the Session usage tile', async () => {
    const user = userEvent.setup()
    const { onClose } = renderLocal()

    await user.click(screen.getByRole('button', { name: 'Session usage' }))

    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(panelSearch().get('dialog')).toBe('usage'))
  })
})
