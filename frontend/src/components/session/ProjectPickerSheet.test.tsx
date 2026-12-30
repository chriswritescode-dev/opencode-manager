import { useState } from 'react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { OpenCodeProject } from '@/api/opencode'
import { ProjectPickerSheet } from './ProjectPickerSheet'
import { readDefaultProject } from './newSessionDefault'
import { makeOpenCodeServer, makeRepo } from '@/test/fixtures/api'
import { createSessionServer } from '@/test/fixtures/sessionServer'
import { renderWithProviders } from '@/test/render'
import { installPointerCapture, installWindowSize } from '@/test/browserFakes'
import type { DraftProject } from './draftProjects'
import type { FetchRoute } from '@/test/fetchFake'

interface HarnessProps {
  serverId: string
  selectedDirectory: string | null
  onSelect?: (project: DraftProject) => void
  onClose?: () => void
}

function Harness({ serverId, selectedDirectory, onSelect, onClose }: HarnessProps) {
  const [open, setOpen] = useState(true)
  const [picked, setPicked] = useState('')

  return (
    <>
      <p data-testid="picked-project">{picked}</p>
      <ProjectPickerSheet
        isOpen={open}
        onClose={() => {
          setOpen(false)
          onClose?.()
        }}
        serverId={serverId}
        selectedDirectory={selectedDirectory}
        onSelect={(project) => {
          setPicked(project.name)
          onSelect?.(project)
        }}
      />
    </>
  )
}

function createProject(id: string, name: string, updated: number): OpenCodeProject {
  return { id, name, canonical: `/remote/${id}`, time: { created: 1, updated, active: updated }, sandboxes: [] }
}

const localRoutes: FetchRoute[] = [
  {
    method: 'GET',
    path: '/api/repos',
    respond: () => ({
      json: [
        makeRepo({ id: 1, name: 'Alpha', fullPath: '/work/alpha' }),
        makeRepo({ id: 2, name: 'Beta', fullPath: '/work/beta' }),
      ],
    }),
  },
]

function remoteRoutes() {
  return createSessionServer({
    remoteServers: [makeOpenCodeServer({ id: 'srv_kitchen' })],
    projects: [createProject('alpha', 'Alpha', 300), createProject('beta', 'Beta', 200)],
  }).routes
}

describe('ProjectPickerSheet', () => {
  beforeAll(() => {
    installPointerCapture()
  })

  it('selects a local repository and closes the sheet', async () => {
    installWindowSize(500)
    const onSelect = vi.fn()
    const onClose = vi.fn()

    renderWithProviders(
      <Harness
        serverId={LOCAL_OPENCODE_SERVER_ID}
        selectedDirectory="/work/alpha"
        onSelect={onSelect}
        onClose={onClose}
      />,
      { auth: false, fetchRoutes: localRoutes },
    )

    expect(await screen.findByRole('option', { name: /Alpha/ })).toHaveAttribute('aria-selected', 'true')

    fireEvent.click(screen.getByRole('option', { name: /Beta/ }))

    await waitFor(() => expect(screen.getByTestId('picked-project')).toHaveTextContent('Beta'))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ directory: '/work/beta', name: 'Beta' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('selects a linked server project and closes the sheet', async () => {
    installWindowSize(500)
    const onSelect = vi.fn()
    const onClose = vi.fn()

    renderWithProviders(
      <Harness
        serverId="srv_kitchen"
        selectedDirectory="/remote/alpha"
        onSelect={onSelect}
        onClose={onClose}
      />,
      { auth: false, fetchRoutes: remoteRoutes() },
    )

    expect(await screen.findByText('Beta')).toBeInTheDocument()
    expect(screen.getByText('Alpha')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Beta'))

    await waitFor(() => expect(screen.getByTestId('picked-project')).toHaveTextContent('Beta'))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ directory: '/remote/beta' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('stores a linked project as the default from the row menu', async () => {
    installWindowSize(500)
    const user = userEvent.setup()

    renderWithProviders(
      <Harness serverId="srv_kitchen" selectedDirectory="/remote/alpha" />,
      { auth: false, fetchRoutes: remoteRoutes() },
    )

    await screen.findByText('Beta')
    await user.click(screen.getByRole('button', { name: 'Actions for Beta' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Set as default' }))

    await waitFor(() => expect(readDefaultProject('srv_kitchen')).toBe('/remote/beta'))
  })

  it('stores a local repository as the default from the row menu', async () => {
    installWindowSize(500)
    const user = userEvent.setup()

    renderWithProviders(
      <Harness serverId={LOCAL_OPENCODE_SERVER_ID} selectedDirectory="/work/alpha" />,
      { auth: false, fetchRoutes: localRoutes },
    )

    await screen.findByRole('option', { name: /Beta/ })
    await user.click(screen.getByRole('button', { name: 'Actions for Beta' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Set as default' }))

    await waitFor(() => expect(readDefaultProject(LOCAL_OPENCODE_SERVER_ID)).toBe('/work/beta'))
  })

  it('filters linked projects by name', async () => {
    installWindowSize(500)
    const user = userEvent.setup()

    renderWithProviders(
      <Harness serverId="srv_kitchen" selectedDirectory="/remote/alpha" />,
      { auth: false, fetchRoutes: remoteRoutes() },
    )

    await screen.findByText('Beta')
    await user.type(screen.getByRole('textbox', { name: 'Search projects' }), 'bet')

    expect(screen.getByText('Beta')).toBeInTheDocument()
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument()
  })

  it('focuses the project search when opened for local repos', async () => {
    installWindowSize(500)
    const user = userEvent.setup()

    renderWithProviders(
      <Harness serverId={LOCAL_OPENCODE_SERVER_ID} selectedDirectory="/work/alpha" />,
      { auth: false, fetchRoutes: localRoutes },
    )

    await screen.findByRole('option', { name: /Beta/ })
    const search = screen.getByPlaceholderText('Search projects...')
    expect(search).toHaveAttribute('role', 'combobox')
    await waitFor(() => expect(search).toHaveFocus())

    await user.keyboard('bet')
    expect(screen.getByRole('option', { name: /Beta/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Alpha/ })).not.toBeInTheDocument()
  })

  it('focuses the project search when opened for a linked server', async () => {
    installWindowSize(500)

    renderWithProviders(
      <Harness serverId="srv_kitchen" selectedDirectory="/remote/alpha" />,
      { auth: false, fetchRoutes: remoteRoutes() },
    )

    await screen.findByText('Beta')
    const search = screen.getByRole('textbox', { name: 'Search projects' })
    await waitFor(() => expect(search).toHaveFocus())
  })
})
