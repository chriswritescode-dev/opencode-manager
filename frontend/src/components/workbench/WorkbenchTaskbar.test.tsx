import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { FormInfo, PermissionRequest } from '@opencode-manager/shared/opencode'
import { connectTestEventStream, renderWithProviders } from '@/test/render'
import { formCreated, permissionAsked } from '@/test/fixtures/events'
import { makeRepo, makeSession } from '@/test/fixtures/api'
import type { FetchRoute } from '@/test/fetchFake'
import { installMatchMedia, installPointerCapture } from '@/test/browserFakes'
import { sessionPageRoutes } from '@/test/sessionPage'
import type { WorkbenchTabInput } from '@/lib/workbench/workbenchReducer'
import { WorkbenchProvider } from './WorkbenchContext'
import { WorkbenchTaskbar } from './WorkbenchTaskbar'
import { useWorkbench } from './workbench-context'

const repoRespond: FetchRoute['respond'] = (_request, params) => {
  const id = Number(params.id)
  return {
    json: makeRepo({
      id,
      name: id === 0 ? 'Assistant' : 'Demo',
      fullPath: id === 0 ? '/assistant/dir' : '/test/repo',
    }),
  }
}

const createSessionRoute = (path: string, id: string): FetchRoute => ({
  method: 'POST',
  path,
  respond: () => ({ json: { data: makeSession({ id }) } }),
})

const extraRoutes: FetchRoute[] = [
  createSessionRoute('/api/opencode/api/session', 'new-session'),
  createSessionRoute('/api/opencode/servers/srv/api/session', 'remote-session'),
]

function tabInput(sessionId: string): WorkbenchTabInput {
  return {
    title: `Chat ${sessionId}`,
    projectLabel: 'Project',
    repoId: 1,
    serverId: LOCAL_OPENCODE_SERVER_ID,
    directory: '/test/repo',
    sessionId,
  }
}

function Harness() {
  const workbench = useWorkbench()

  return (
    <div>
      <WorkbenchTaskbar />
      <span data-testid="tabs">
        {workbench?.state.tabs.map((tab) => `${tab.id}:${tab.mode}`).join(',') ?? ''}
      </span>
      <span data-testid="active">{workbench?.state.activeDockedTabId ?? ''}</span>
      <span data-testid="tab-server">{workbench?.state.tabs[0]?.serverId ?? ''}</span>
      <span data-testid="tab-directory">{workbench?.state.tabs[0]?.directory ?? ''}</span>
      <button onClick={() => workbench?.openSession(tabInput('ses-a'), 'floating')}>seed A</button>
      <button onClick={() => workbench?.openSession(tabInput('ses-b'), 'floating')}>seed B</button>
      <button onClick={() => workbench?.openSession(tabInput('ses-c'), 'docked')}>seed docked C</button>
      <button onClick={() => workbench?.openSession(tabInput('ses-d'), 'docked')}>seed docked D</button>
      <button onClick={() => workbench?.setDockExpanded(false)}>collapse</button>
    </div>
  )
}

function renderTaskbar(route = '/repos/1') {
  return renderWithProviders(
    <WorkbenchProvider>
      <Harness />
    </WorkbenchProvider>,
    {
      route,
      events: true,
      fetchRoutes: sessionPageRoutes({ repoRespond, extraRoutes }),
    },
  )
}

function segments(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-workbench-taskbar-tab]'))
}

function segmentButton(index: number): HTMLButtonElement {
  const segment = segments()[index]
  if (!segment) throw new Error(`segment ${index} is missing`)
  const button = segment.querySelector<HTMLButtonElement>('button[aria-pressed]')
  if (!button) throw new Error(`segment ${index} has no main button`)
  return button
}

function isPressed(index: number): boolean {
  return segmentButton(index).getAttribute('aria-pressed') === 'true'
}

function seed(label: string): void {
  fireEvent.click(screen.getByText(label))
}

async function createWithScope(route = '/repos/1') {
  const result = renderTaskbar(route)
  const button = screen.getByRole('button', { name: 'New chat' })
  await waitFor(() => expect(button).not.toBeDisabled())
  fireEvent.click(button)
  return result
}

describe('WorkbenchTaskbar', () => {
  beforeEach(() => {
    installMatchMedia(false)
    installPointerCapture()
  })

  it('shows the empty state with the new chat action and zero counts', () => {
    renderTaskbar()

    expect(screen.getByRole('button', { name: 'New chat' })).toBeInTheDocument()
    expect(screen.getByText('No open workbench sessions')).toBeInTheDocument()
    expect(screen.getByText('0F·0D')).toBeInTheDocument()
  })

  it('creates a session for the repo directory and opens a floating window', async () => {
    const { fetchFake } = await createWithScope('/repos/1')

    await waitFor(() =>
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session')?.body).toMatchObject({
        location: { directory: '/test/repo' },
      }),
    )
    await waitFor(() => expect(screen.getByTestId('tabs')).toHaveTextContent('wb-1:floating'))
    expect(screen.getByText('1F·0D')).toBeInTheDocument()
  })

  it('opens docked while the dock is expanded', async () => {
    renderTaskbar('/repos/1')
    seed('seed docked C')
    await waitFor(() => expect(screen.getByTestId('tabs')).toHaveTextContent('wb-1:docked'))

    const button = screen.getByRole('button', { name: 'New chat' })
    await waitFor(() => expect(button).not.toBeDisabled())
    fireEvent.click(button)

    await waitFor(() =>
      expect(screen.getByTestId('tabs')).toHaveTextContent('wb-1:docked,wb-2:docked'),
    )
    expect(screen.getByText('0F·2D')).toBeInTheDocument()
  })

  it('uses the Assistant workspace when the route has no repo', async () => {
    const { fetchFake } = await createWithScope('/')

    await waitFor(() =>
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session')?.body).toMatchObject({
        location: { directory: '/assistant/dir' },
      }),
    )
  })

  it('uses the linked server and directory on a remote project route', async () => {
    const { fetchFake } = await createWithScope('/servers/srv/projects?directory=/x')

    await waitFor(() =>
      expect(
        fetchFake.lastRequest('POST', '/api/opencode/servers/srv/api/session')?.body,
      ).toMatchObject({ location: { directory: '/x' } }),
    )
    await waitFor(() => expect(screen.getByTestId('tab-server')).toHaveTextContent('srv'))
    expect(screen.getByTestId('tab-directory')).toHaveTextContent('/x')
  })

  it('tears a docked tab off into a floating window past the threshold', async () => {
    renderTaskbar('/repos/1')
    seed('seed docked C')
    await waitFor(() => expect(screen.getByTestId('tabs')).toHaveTextContent('wb-1:docked'))

    const button = segmentButton(0)
    fireEvent.pointerDown(button, { button: 0, pointerId: 1, clientY: 600, clientX: 400 })
    fireEvent.pointerMove(button, { pointerId: 1, clientY: 560, clientX: 400 })

    await waitFor(() => expect(screen.getByTestId('tabs')).toHaveTextContent('wb-1:floating'))
  })

  it('docks all floating tabs and shows the count', async () => {
    renderTaskbar('/repos/1')
    seed('seed A')
    seed('seed B')
    await waitFor(() => expect(screen.getByText('2F·0D')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: 'Dock all' }))

    await waitFor(() =>
      expect(screen.getByTestId('tabs')).toHaveTextContent('wb-1:docked,wb-2:docked'),
    )
    expect(screen.getByText('0F·2D')).toBeInTheDocument()
  })

  it('shows a needs-input badge for a session with pending requests', async () => {
    const { eventStream } = renderTaskbar('/repos/1')
    seed('seed A')
    await waitFor(() => expect(screen.getByTestId('tabs')).toHaveTextContent('wb-1:floating'))

    await connectTestEventStream(eventStream)
    const permission: PermissionRequest = {
      id: 'permission-1',
      sessionID: 'ses-a',
      action: 'bash',
      resources: ['ls'],
      metadata: {},
    }
    const form: FormInfo = {
      id: 'form-1',
      sessionID: 'ses-a',
      title: 'Continue',
      fields: [{ key: 'q0', title: 'Confirm', type: 'string', options: [] }],
    }
    act(() => {
      eventStream?.message(permissionAsked(permission, { directory: '/test/repo' }))
      eventStream?.message(formCreated(form, { directory: '/test/repo' }))
    })

    expect(await screen.findByLabelText('2 pending requests')).toBeInTheDocument()
  })

  it('minimizes the frontmost floating tab into the dock when clicked while expanded', async () => {
    renderTaskbar('/repos/1')
    seed('seed A')
    seed('seed B')
    seed('seed docked C')
    await waitFor(() =>
      expect(screen.getByTestId('tabs')).toHaveTextContent('wb-1:floating,wb-2:floating,wb-3:docked'),
    )

    fireEvent.click(segmentButton(1))

    await waitFor(() =>
      expect(screen.getByTestId('tabs')).toHaveTextContent('wb-1:floating,wb-2:docked,wb-3:docked'),
    )
    expect(isPressed(1)).toBe(true)
  })

  it('raises a background floating tab when clicked', async () => {
    renderTaskbar('/repos/1')
    seed('seed A')
    seed('seed B')
    seed('seed docked C')
    await waitFor(() => expect(isPressed(1)).toBe(true))
    expect(isPressed(0)).toBe(false)

    fireEvent.click(segmentButton(0))

    await waitFor(() => expect(isPressed(0)).toBe(true))
    expect(isPressed(1)).toBe(false)
  })

  it('selects another docked tab when clicked while expanded', async () => {
    renderTaskbar('/repos/1')
    seed('seed docked C')
    seed('seed docked D')
    await waitFor(() => expect(isPressed(1)).toBe(true))

    fireEvent.click(segmentButton(0))

    await waitFor(() => expect(isPressed(0)).toBe(true))
    expect(isPressed(1)).toBe(false)
  })

  it('floats a docked tab and minimizes the previous frontmost when clicked while collapsed', async () => {
    renderTaskbar('/repos/1')
    seed('seed A')
    seed('seed docked C')
    fireEvent.click(screen.getByText('collapse'))
    await waitFor(() => expect(screen.getByTestId('tabs')).toHaveTextContent('wb-1:floating,wb-2:docked'))

    fireEvent.click(segmentButton(1))

    await waitFor(() =>
      expect(screen.getByTestId('tabs')).toHaveTextContent('wb-1:docked,wb-2:floating'),
    )
    expect(isPressed(1)).toBe(true)
  })
})
