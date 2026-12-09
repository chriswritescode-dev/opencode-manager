import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { Link, Route, Routes } from 'react-router-dom'
import type { ReactNode } from 'react'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { SessionMessageInfo } from '@opencode-manager/shared/opencode'
import { KeyboardShortcutsProvider } from '@/contexts/KeyboardShortcutsContext'
import type { WorkbenchTabInput } from '@/lib/workbench/workbenchReducer'
import { installMatchMedia, installNavigationRequest, installWindowSize } from '@/test/browserFakes'
import { TooltipProvider } from '@/components/ui/tooltip'
import { appRoutes } from '@/test/fixtures/appRoutes'
import { makeRepo, makeSession, makeUserMessage } from '@/test/fixtures/api'
import type { FetchRoute } from '@/test/fetchFake'
import { renderWithProviders } from '@/test/render'
import { sessionPageRoutes } from '@/test/sessionPage'
import { DesktopWorkbench } from './DesktopWorkbench'
import { WorkbenchProvider } from './WorkbenchContext'
import { useWorkbench } from './workbench-context'

const repo = makeRepo({ id: 1, name: 'Demo', fullPath: '/test/repo' })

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

const CHAT_INPUT: WorkbenchTabInput = {
  title: 'Chat',
  projectLabel: 'Demo',
  repoId: 1,
  serverId: LOCAL_OPENCODE_SERVER_ID,
  directory: '/test/repo',
  sessionId: 'session-1',
}

function Harness({ children }: { children?: ReactNode }) {
  const workbench = useWorkbench()

  return (
    <div>
      <button onClick={() => workbench?.openSession(CHAT_INPUT, 'floating')}>open chat</button>
      {children}
    </div>
  )
}

function routes(messages: SessionMessageInfo[] = []): FetchRoute[] {
  return [
    ...appRoutes({
      repos: [repo],
      sessions: [
        makeSession({ id: 'session-1', location: { directory: '/test/repo' } }),
        makeSession({ id: 'new-session', location: { directory: '/test/repo' } }),
      ],
    }),
    ...sessionPageRoutes({ repoRespond, messages }),
  ]
}

function renderWorkbench(route = '/repos/1', messages?: SessionMessageInfo[]) {
  return renderWithProviders(
    <KeyboardShortcutsProvider>
      <WorkbenchProvider>
        <Harness>
          <Link to="/repos/2">go repo two</Link>
          <Routes>
            <Route path="/repos/1" element={<div>repo one route</div>} />
            <Route path="/repos/2" element={<div>repo two route</div>} />
          </Routes>
          <DesktopWorkbench />
        </Harness>
      </WorkbenchProvider>
    </KeyboardShortcutsProvider>,
    {
      route,
      events: true,
      tts: true,
      fetchRoutes: routes(messages),
    },
  )
}

describe('DesktopWorkbench', () => {
  beforeEach(() => {
    installMatchMedia(false)
  })

  it('renders nothing below the desktop breakpoint', async () => {
    installWindowSize(500)

    renderWithProviders(
      <WorkbenchProvider>
        <DesktopWorkbench />
      </WorkbenchProvider>,
      { route: '/repos/1', events: true, tts: true, fetchRoutes: routes() },
    )

    await waitFor(() =>
      expect(document.querySelector('[data-workbench-taskbar]')).toBeNull(),
    )
  })

  it('keeps one mounted pane host and pane across route navigation', async () => {
    installWindowSize(1200)

    renderWorkbench('/repos/1')
    fireEvent.click(screen.getByText('open chat'))

    await waitFor(() =>
      expect(document.querySelector('[data-session-chat-pane]')).not.toBeNull(),
    )

    const host = document.querySelector<HTMLElement>('[data-workbench-pane-host]')
    const pane = document.querySelector<HTMLElement>('[data-session-chat-pane]')
    expect(host).not.toBeNull()
    expect(pane).not.toBeNull()
    expect(document.querySelectorAll('[data-workbench-pane-host]')).toHaveLength(1)

    fireEvent.click(screen.getByText('go repo two'))
    await screen.findByText('repo two route')

    expect(document.querySelector('[data-workbench-pane-host]')).toBe(host)
    expect(document.querySelector('[data-session-chat-pane]')).toBe(pane)
    expect(document.querySelectorAll('[data-workbench-pane-host]')).toHaveLength(1)
  })

  it('shows the real chat transcript inside a floating window', async () => {
    installWindowSize(1200)

    renderWorkbench('/repos/1', [makeUserMessage({ text: 'Workbench transcript' })])
    fireEvent.click(screen.getByText('open chat'))

    expect(await screen.findByText('Workbench transcript')).toBeInTheDocument()
    expect(document.querySelector('[data-workbench-floating-layer]')).not.toBeNull()
  })

  it('hides the route area when the dock is maximized', async () => {
    installWindowSize(1200)
    installNavigationRequest()
    const { AppShell } = await import('@/App')

    renderWithProviders(
      <TooltipProvider>
        <AppShell />
      </TooltipProvider>,
      { route: '/repos/1', events: true, tts: true, fetchRoutes: routes() },
    )

    const toolbar = await screen.findByRole('toolbar', { name: 'Workbench' })
    const newChat = screen.getByRole('button', { name: 'New chat' })
    await waitFor(() => expect(newChat).not.toBeDisabled())
    fireEvent.click(newChat)

    await waitFor(() => expect(toolbar).toHaveTextContent('1F·0D'))
    fireEvent.click(screen.getByRole('button', { name: 'Dock all' }))

    await waitFor(() => expect(document.querySelector('[data-workbench-dock]')).not.toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Maximize dock' }))

    const main = document.querySelector('main')
    expect(main).not.toBeNull()
    expect(main?.parentElement).toHaveClass('hidden')
  })
})
