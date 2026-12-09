import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { TerminalInfo } from '@opencode-manager/shared/types'
import { KeyboardShortcutsProvider } from '@/contexts/KeyboardShortcutsContext'
import { TestEventStreamTransport } from '@/lib/opencode-event-stream'
import type { WorkbenchTabInput } from '@/lib/workbench/workbenchReducer'
import { connectTestEventStream, renderWithProviders } from '@/test/render'
import type { FetchRoute } from '@/test/fetchFake'
import { installMatchMedia, installWebSocket } from '@/test/browserFakes'
import { sessionPageRoutes } from '@/test/sessionPage'
import { WorkbenchProvider } from './WorkbenchContext'
import { WorkbenchLayoutSwitcher } from './WorkbenchLayoutSwitcher'
import { WorkbenchPaneBody } from './WorkbenchPaneBody'
import { useWorkbench } from './workbench-context'

const terminals: TerminalInfo[] = [
  { id: 't1', title: 'Terminal', kind: 'shell', cwd: '/test/repo', status: 'running' },
  { id: 't2', title: 'Build', kind: 'action', actionId: 'build', cwd: '/test/repo', status: 'exited', exitCode: 0 },
]

const terminalRoutes: FetchRoute[] = [
  { method: 'GET', path: '/api/repos/1/terminals', respond: () => ({ json: { terminals } }) },
]

const CHAT_INPUT: WorkbenchTabInput = {
  title: 'Chat',
  projectLabel: 'Project',
  repoId: 1,
  serverId: LOCAL_OPENCODE_SERVER_ID,
  directory: '/test/repo',
  sessionId: 'session-1',
}

const TERMINAL_INPUT: WorkbenchTabInput = {
  title: 'Terminal',
  projectLabel: 'Project',
  repoId: 1,
  serverId: LOCAL_OPENCODE_SERVER_ID,
  directory: '/test/repo',
  terminalTarget: { kind: 'repo', repoId: 1 },
}

const PAIRED_INPUT: WorkbenchTabInput = {
  ...CHAT_INPUT,
  terminalTarget: { kind: 'repo', repoId: 1 },
}

const SECOND_CHAT_INPUT: WorkbenchTabInput = {
  ...CHAT_INPUT,
  title: 'Second chat',
  sessionId: 'session-2',
}

function PaneHarness({ input }: { input: WorkbenchTabInput }) {
  const workbench = useWorkbench()
  const tab = workbench?.state.tabs[0]

  return (
    <div>
      <button onClick={() => workbench?.openSession(input, 'docked')}>open</button>
      {tab ? <WorkbenchPaneBody tab={tab} /> : null}
      {tab ? <WorkbenchLayoutSwitcher tab={tab} /> : null}
    </div>
  )
}

function FloatingBodyHarness() {
  const workbench = useWorkbench()

  return (
    <div>
      <button onClick={() => workbench?.openSession(CHAT_INPUT, 'floating')}>open one</button>
      <button onClick={() => workbench?.openSession(SECOND_CHAT_INPUT, 'floating')}>open two</button>
      <span data-testid="floating-order">{workbench?.state.floatingOrder.join(',') ?? ''}</span>
      {workbench?.state.tabs.map((tab) => <WorkbenchPaneBody key={tab.id} tab={tab} />)}
    </div>
  )
}

function renderTwoFloatingPanes() {
  renderWithProviders(
    <KeyboardShortcutsProvider>
      <WorkbenchProvider>
        <FloatingBodyHarness />
      </WorkbenchProvider>
    </KeyboardShortcutsProvider>,
    {
      route: '/repos/1/sessions/session-1',
      events: true,
      tts: true,
      fetchRoutes: sessionPageRoutes({ extraRoutes: terminalRoutes }),
    },
  )
  fireEvent.click(screen.getByText('open one'))
  fireEvent.click(screen.getByText('open two'))
}

function paneRoot(id: string): HTMLElement {
  const pane = document.querySelector<HTMLElement>(`[data-workbench-pane="${id}"]`)
  if (!pane) throw new Error(`pane ${id} missing`)
  return pane
}

function renderPane(input: WorkbenchTabInput) {
  const eventStream = new TestEventStreamTransport()
  const result = renderWithProviders(
    <KeyboardShortcutsProvider>
      <WorkbenchProvider>
        <PaneHarness input={input} />
      </WorkbenchProvider>
    </KeyboardShortcutsProvider>,
    {
      route: '/repos/1/sessions/session-1',
      events: true,
      eventStream,
      tts: true,
      fetchRoutes: sessionPageRoutes({ extraRoutes: terminalRoutes }),
    },
  )
  fireEvent.click(screen.getByText('open'))
  return { ...result, eventStream }
}

function terminalView(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-terminal-id="${id}"]`)
  if (!element) throw new Error(`terminal ${id} missing`)
  return element
}

describe('WorkbenchPaneBody', () => {
  beforeEach(() => {
    installMatchMedia(false)
    installWebSocket()
  })

  it('renders one pane-scoped chat for a chat-only tab', async () => {
    renderPane(CHAT_INPUT)

    await waitFor(() => expect(document.querySelector('[data-session-chat-pane]')).not.toBeNull())
    expect(document.querySelectorAll('[data-session-chat-pane]')).toHaveLength(1)
    expect(document.querySelector('[data-workbench-pane-terminal]')).toBeNull()
    expect(screen.queryByRole('group', { name: 'Pane layout' })).not.toBeInTheDocument()
  })

  it('renders one terminal for a terminal-only tab', async () => {
    renderPane(TERMINAL_INPUT)

    await waitFor(() => expect(document.querySelector('[data-terminal-id="t1"]')).not.toBeNull())
    expect(document.querySelector('[data-workbench-pane-chat]')).toBeNull()
    expect(screen.queryByRole('group', { name: 'Pane layout' })).not.toBeInTheDocument()
  })

  it('renders both panes for a paired tab and the switcher hides one', async () => {
    renderPane(PAIRED_INPUT)

    await waitFor(() => expect(document.querySelector('[data-session-chat-pane]')).not.toBeNull())
    await waitFor(() => expect(document.querySelector('[data-terminal-id="t1"]')).not.toBeNull())

    const chatWrapper = document.querySelector<HTMLElement>('[data-workbench-pane-chat]')
    const terminalWrapper = document.querySelector<HTMLElement>('[data-workbench-pane-terminal]')
    expect(chatWrapper).not.toHaveClass('hidden')
    expect(terminalWrapper).not.toHaveClass('hidden')

    const switcher = screen.getByRole('group', { name: 'Pane layout' })
    fireEvent.click(within(switcher).getByRole('button', { name: 'Terminal' }))

    expect(chatWrapper).toHaveClass('hidden')
    expect(terminalWrapper).not.toHaveClass('hidden')
    expect(document.querySelectorAll('[data-session-chat-pane]')).toHaveLength(1)
    expect(document.querySelectorAll('[data-terminal-id="t1"]')).toHaveLength(1)
  })

  it('reports a terminal selection change into the tab', async () => {
    renderPane(TERMINAL_INPUT)

    await waitFor(() => expect(document.querySelector('[data-terminal-id="t1"]')).not.toBeNull())
    expect(terminalView('t1')).not.toHaveClass('hidden')
    expect(terminalView('t2')).toHaveClass('hidden')

    fireEvent.click(screen.getByText('Build'))

    await waitFor(() => expect(terminalView('t2')).not.toHaveClass('hidden'))
    expect(terminalView('t1')).toHaveClass('hidden')
  })

  it('never reports stream visibility for a workbench chat', async () => {
    const { eventStream } = renderPane(CHAT_INPUT)

    await waitFor(() => expect(document.querySelector('[data-session-chat-pane]')).not.toBeNull())
    await connectTestEventStream(eventStream)

    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })

    expect(eventStream.posts.filter((post) => post.path === '/api/sse/visibility')).toHaveLength(0)
  })

  it('raises its floating tab when the pane root receives a pointer down', async () => {
    renderTwoFloatingPanes()
    expect(screen.getByTestId('floating-order')).toHaveTextContent('wb-1,wb-2')

    fireEvent.pointerDown(paneRoot('wb-1'), { button: 0, pointerId: 1, clientX: 10, clientY: 10 })

    await waitFor(() => expect(screen.getByTestId('floating-order')).toHaveTextContent('wb-2,wb-1'))
  })

  it('raises its floating tab when focus enters the pane root', async () => {
    renderTwoFloatingPanes()
    expect(screen.getByTestId('floating-order')).toHaveTextContent('wb-1,wb-2')

    fireEvent.focusIn(paneRoot('wb-1'))

    await waitFor(() => expect(screen.getByTestId('floating-order')).toHaveTextContent('wb-2,wb-1'))
  })
})
