import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { TerminalInfo } from '@opencode-manager/shared/types'
import { KeyboardShortcutsProvider } from '@/contexts/KeyboardShortcutsContext'
import type { WorkbenchTabInput } from '@/lib/workbench/workbenchReducer'
import {
  WORKBENCH_DOCK_DEFAULT_HEIGHT,
  WORKBENCH_DOCK_KEY_COARSE_STEP,
  WORKBENCH_DOCK_KEY_STEP,
  WORKBENCH_DOCK_MIN_HEIGHT,
  maxDockHeight,
} from '@/lib/workbench/workbenchGeometry'
import { WORKBENCH_DOCK_HEIGHT_STORAGE_KEY } from '@/lib/workbench/workbenchStorage'
import {
  installMatchMedia,
  installPointerCapture,
  installWebSocket,
  installWindowSize,
} from '@/test/browserFakes'
import type { FetchRoute } from '@/test/fetchFake'
import { makeSession } from '@/test/fixtures/api'
import { renderWithProviders } from '@/test/render'
import { sessionPageRoutes } from '@/test/sessionPage'
import { WorkbenchProvider } from './WorkbenchContext'
import { WorkbenchDock } from './WorkbenchDock'
import { WorkbenchPaneHostProvider } from './WorkbenchPaneHost'
import { useWorkbench } from './workbench-context'

const terminals: TerminalInfo[] = [
  { id: 't1', title: 'Terminal', kind: 'shell', cwd: '/test/repo', status: 'running' },
]

const extraRoutes: FetchRoute[] = [
  { method: 'GET', path: '/api/repos/1/terminals', respond: () => ({ json: { terminals } }) },
  {
    method: 'GET',
    path: '/api/opencode/api/vcs',
    respond: () => ({ json: { data: { branch: { current: 'main' } } } }),
  },
]

const sessionRespond: FetchRoute['respond'] = (_request, params) => ({
  json: { data: makeSession({ id: params.sessionId, location: { directory: '/test/repo' } }) },
})

const CHAT_INPUT: WorkbenchTabInput = {
  title: 'Chat',
  projectLabel: 'Project',
  repoId: 1,
  serverId: LOCAL_OPENCODE_SERVER_ID,
  directory: '/test/repo',
  sessionId: 'session-1',
}

const SECOND_CHAT_INPUT: WorkbenchTabInput = {
  ...CHAT_INPUT,
  title: 'Second chat',
  sessionId: 'session-2',
}

const PAIRED_INPUT: WorkbenchTabInput = {
  ...CHAT_INPUT,
  title: 'Paired',
  sessionId: 'session-3',
  terminalTarget: { kind: 'repo', repoId: 1 },
}

function Harness() {
  const workbench = useWorkbench()

  return (
    <WorkbenchPaneHostProvider>
      <button onClick={() => workbench?.openSession(CHAT_INPUT, 'docked')}>open chat</button>
      <button onClick={() => workbench?.openSession(SECOND_CHAT_INPUT, 'docked')}>open second</button>
      <button onClick={() => workbench?.openSession(PAIRED_INPUT, 'docked')}>open paired</button>
      <button onClick={() => workbench?.setDockExpanded(false)}>collapse</button>
      <button onClick={() => workbench?.setDockExpanded(true)}>expand</button>
      <span data-testid="tab-count">{workbench?.state.tabs.length ?? 0}</span>
      <span data-testid="viewport-height">{workbench?.viewport.height ?? 0}</span>
      <WorkbenchDock />
    </WorkbenchPaneHostProvider>
  )
}

function renderDock() {
  return renderWithProviders(
    <KeyboardShortcutsProvider>
      <WorkbenchProvider>
        <Harness />
      </WorkbenchProvider>
    </KeyboardShortcutsProvider>,
    {
      route: '/repos/1/sessions/session-1',
      events: true,
      tts: true,
      fetchRoutes: sessionPageRoutes({ extraRoutes, sessionRespond }),
    },
  )
}

function dock(): HTMLElement {
  const node = document.querySelector<HTMLElement>('[data-workbench-dock]')
  if (!node) throw new Error('dock is missing')
  return node
}

function separator(): HTMLElement {
  return screen.getByRole('separator', { name: 'Resize workbench dock' })
}

function storedDockHeight(): string | null {
  return window.localStorage.getItem(WORKBENCH_DOCK_HEIGHT_STORAGE_KEY)
}

describe('WorkbenchDock', () => {
  beforeEach(() => {
    installMatchMedia(false)
    installPointerCapture()
    installWebSocket()
    installWindowSize(1024, 768)
  })

  it('renders nothing when no tab is docked', () => {
    renderDock()

    expect(document.querySelector('[data-workbench-dock]')).toBeNull()
    expect(screen.queryByRole('separator', { name: 'Resize workbench dock' })).toBeNull()
  })

  it('shows the project label and branch in the micro-bar and hosts the active pane', async () => {
    renderDock()
    fireEvent.click(screen.getByText('open chat'))

    await waitFor(() => expect(screen.getByText('Project · main')).toBeInTheDocument())
    await waitFor(() => expect(dock().querySelector('[data-workbench-pane="wb-1"]')).not.toBeNull())
  })

  it('resizes with the keyboard steps, jumps home and clamps, persisting the height', async () => {
    renderDock()
    fireEvent.click(screen.getByText('open chat'))
    await waitFor(() => expect(separator()).toHaveAttribute('aria-valuenow', '280'))
    const viewportHeight = Number(screen.getByTestId('viewport-height').textContent)
    const maximum = maxDockHeight(viewportHeight)
    expect(separator()).toHaveAttribute('aria-valuemin', String(WORKBENCH_DOCK_MIN_HEIGHT))
    expect(separator()).toHaveAttribute('aria-valuemax', String(maximum))

    fireEvent.keyDown(separator(), { key: 'ArrowUp' })
    expect(separator()).toHaveAttribute('aria-valuenow', String(WORKBENCH_DOCK_DEFAULT_HEIGHT + WORKBENCH_DOCK_KEY_STEP))
    await waitFor(() => expect(storedDockHeight()).toBe('296'))

    fireEvent.keyDown(separator(), { key: 'ArrowUp', shiftKey: true })
    expect(separator()).toHaveAttribute(
      'aria-valuenow',
      String(WORKBENCH_DOCK_DEFAULT_HEIGHT + WORKBENCH_DOCK_KEY_STEP + WORKBENCH_DOCK_KEY_COARSE_STEP),
    )

    fireEvent.keyDown(separator(), { key: 'Home' })
    expect(separator()).toHaveAttribute('aria-valuenow', String(WORKBENCH_DOCK_DEFAULT_HEIGHT))

    fireEvent.keyDown(separator(), { key: 'ArrowDown' })
    expect(separator()).toHaveAttribute('aria-valuenow', String(WORKBENCH_DOCK_DEFAULT_HEIGHT - WORKBENCH_DOCK_KEY_STEP))
    await waitFor(() => expect(storedDockHeight()).toBe('264'))

    for (let press = 0; press < 10; press += 1) {
      fireEvent.keyDown(separator(), { key: 'ArrowDown', shiftKey: true })
    }
    expect(separator()).toHaveAttribute('aria-valuenow', String(WORKBENCH_DOCK_MIN_HEIGHT))

    for (let press = 0; press < 10; press += 1) {
      fireEvent.keyDown(separator(), { key: 'ArrowUp', shiftKey: true })
    }
    expect(separator()).toHaveAttribute('aria-valuenow', String(maximum))
  })

  it('resizes with a pointer drag and commits the height on release', async () => {
    renderDock()
    fireEvent.click(screen.getByText('open chat'))
    await waitFor(() => expect(separator()).toHaveAttribute('aria-valuenow', '280'))

    const handle = separator()
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 200, clientY: 400 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 200, clientY: 350 })
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 200, clientY: 350 })

    await waitFor(() => expect(separator()).toHaveAttribute('aria-valuenow', '330'))
    await waitFor(() => expect(storedDockHeight()).toBe('330'))
  })

  it('discards a pointer drag on pointercancel and leaves the height unchanged', async () => {
    renderDock()
    fireEvent.click(screen.getByText('open chat'))
    await waitFor(() => expect(separator()).toHaveAttribute('aria-valuenow', '280'))

    const handle = separator()
    fireEvent.pointerDown(handle, { button: 0, pointerId: 2, clientX: 200, clientY: 400 })
    fireEvent.pointerMove(handle, { pointerId: 2, clientX: 200, clientY: 350 })
    fireEvent.pointerCancel(handle, { pointerId: 2, clientX: 200, clientY: 350 })

    expect(separator()).toHaveAttribute('aria-valuenow', '280')
    expect(dock().style.height).toBe('280px')
    expect(storedDockHeight()).not.toBe('330')
  })

  it('shows the pane switcher only for a paired tab', async () => {
    renderDock()
    fireEvent.click(screen.getByText('open chat'))

    await waitFor(() => expect(document.querySelector('[data-session-chat-pane]')).not.toBeNull())
    expect(screen.queryByRole('group', { name: 'Pane layout' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('open paired'))

    await waitFor(() => expect(screen.getByRole('group', { name: 'Pane layout' })).toBeInTheDocument())
  })

  it('pops the active tab out and collapses the dock when it was the only tab', async () => {
    renderDock()
    fireEvent.click(screen.getByText('open chat'))
    await waitFor(() => expect(document.querySelector('[data-workbench-dock]')).not.toBeNull())

    fireEvent.click(screen.getByLabelText('Pop out'))

    await waitFor(() => expect(document.querySelector('[data-workbench-dock]')).toBeNull())
    expect(screen.getByTestId('tab-count')).toHaveTextContent('1')
  })

  it('collapses, resets maximize and restores the dock on expand', async () => {
    renderDock()
    fireEvent.click(screen.getByText('open chat'))
    await waitFor(() => expect(document.querySelector('[data-workbench-dock]')).not.toBeNull())

    fireEvent.click(screen.getByLabelText('Maximize dock'))

    await waitFor(() => expect(screen.getByLabelText('Restore dock')).toBeInTheDocument())
    expect(screen.queryByRole('separator', { name: 'Resize workbench dock' })).toBeNull()
    expect(dock()).toHaveClass('flex-1')
    expect(dock().style.height).toBe('')

    fireEvent.click(screen.getByLabelText('Collapse dock'))

    await waitFor(() => expect(document.querySelector('[data-workbench-dock]')).toBeNull())
    fireEvent.click(screen.getByText('expand'))

    await waitFor(() => expect(screen.getByLabelText('Maximize dock')).toBeInTheDocument())
    expect(screen.queryByLabelText('Restore dock')).toBeNull()
  })
})
