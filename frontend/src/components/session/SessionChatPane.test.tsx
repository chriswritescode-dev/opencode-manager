import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { DEFAULT_KEYBOARD_SHORTCUTS } from '@/api/types/settings'
import { KeyboardShortcutsProvider } from '@/contexts/KeyboardShortcutsContext'
import { SessionChatPane, type SessionChatPaneProps } from '@/components/session/SessionChatPane'
import { useUIState } from '@/stores/uiStateStore'
import { installMatchMedia, installWindowSize } from '@/test/browserFakes'
import { makeSession, makeSettingsResponse, makeUserMessage, makeUserPreferences } from '@/test/fixtures/api'
import { renderWithProviders } from '@/test/render'
import { sessionPageRoutes } from '@/test/sessionPage'
import { LocationCatcher } from '@/test/test-components'
import { createCommandActionsMock } from '@/test/test-utils'
import type { FetchRoute } from '@/test/fetchFake'

function paneProps(overrides: Partial<SessionChatPaneProps> = {}): SessionChatPaneProps {
  return {
    sessionId: 'session-1',
    serverId: LOCAL_OPENCODE_SERVER_ID,
    directory: '/test/repo',
    repoId: 1,
    shortcutScope: 'page',
    reportsVisibility: false,
    autoPlayResponses: false,
    autoOpenWalkthrough: false,
    onOpenSession: vi.fn(),
    routeCommandActions: createCommandActionsMock(),
    ...overrides,
  }
}

function renderPane(overrides: Partial<SessionChatPaneProps> = {}, routes: FetchRoute[] = sessionPageRoutes()) {
  const props = paneProps(overrides)
  const capturedPathname = { current: '' }
  const capturedSearch = { current: '' }
  const result = renderWithProviders(
    <KeyboardShortcutsProvider>
      <LocationCatcher capturedPathname={capturedPathname} capturedSearch={capturedSearch} />
      <SessionChatPane {...props} />
    </KeyboardShortcutsProvider>,
    { route: '/', events: true, tts: true, fetchRoutes: routes },
  )
  return { ...result, props, capturedPathname, capturedSearch }
}

function paneSessionRoutes() {
  const shortcutRoute: FetchRoute = {
    method: 'GET',
    path: '/api/settings',
    respond: () => ({
      json: makeSettingsResponse({
        preferences: makeUserPreferences({
          keyboardShortcuts: { ...DEFAULT_KEYBOARD_SHORTCUTS, submit: 'Alt+Enter' },
        }),
      }),
    }),
  }
  return [
    shortcutRoute,
    ...sessionPageRoutes({
      sessionRespond: (_request, params) => ({
        json: { data: makeSession({ id: params.sessionId, location: { directory: '/test/repo' } }) },
      }),
    }),
  ]
}

function renderTwoPanes() {
  const propsA = paneProps({ sessionId: 'session-a', shortcutScope: 'pane' })
  const propsB = paneProps({ sessionId: 'session-b', shortcutScope: 'pane' })
  const result = renderWithProviders(
    <KeyboardShortcutsProvider>
      <SessionChatPane {...propsA} />
      <SessionChatPane {...propsB} />
    </KeyboardShortcutsProvider>,
    { route: '/', events: true, tts: true, fetchRoutes: paneSessionRoutes() },
  )
  const panes = () => Array.from(document.querySelectorAll<HTMLElement>('[data-session-chat-pane]'))
  return { ...result, propsA, propsB, panes }
}

function promptIn(pane: HTMLElement): HTMLTextAreaElement {
  const element = pane.querySelector('[data-prompt-input]')
  if (!(element instanceof HTMLTextAreaElement)) throw new Error('prompt textarea is not rendered')
  return element
}

function submitIn(pane: HTMLElement): HTMLButtonElement {
  const element = pane.querySelector('[data-submit-prompt]')
  if (!(element instanceof HTMLButtonElement)) throw new Error('submit button is not rendered')
  return element
}

describe('SessionChatPane', () => {
  beforeEach(() => {
    installMatchMedia(false)
    installWindowSize(900)
  })

  it('renders the transcript outside a session route', async () => {
    renderPane({}, sessionPageRoutes({ messages: [makeUserMessage({ id: 'msg_1', text: 'Pane transcript' })] }))

    expect(await screen.findByText('Pane transcript')).toBeInTheDocument()
    expect(screen.getByTestId('prompt-overlay')).toBeInTheDocument()
  })

  it('opens the created session for the /new command without navigating', async () => {
    const created = makeSession({ id: 'created-session', title: 'Created', location: { directory: '/test/repo' } })
    const createRoute: FetchRoute = {
      method: 'POST',
      path: '/api/opencode/api/session',
      respond: () => ({ json: { data: created } }),
    }
    const { props, capturedPathname } = renderPane(
      {},
      sessionPageRoutes({ extraRoutes: [createRoute] }),
    )

    const textarea = await waitFor(() => promptIn(document.body))
    fireEvent.change(textarea, { target: { value: '/new' } })
    fireEvent.click(await screen.findByTitle('Send'))

    await waitFor(() => expect(props.onOpenSession).toHaveBeenCalledWith('created-session'))
    expect(capturedPathname.current).toBe('/')
  })

  it('scopes the submit shortcut to the pane the shortcut fired in', async () => {
    const { panes } = renderTwoPanes()
    await waitFor(() => expect(panes()).toHaveLength(2))
    const [paneA, paneB] = panes()

    fireEvent.change(promptIn(paneA), { target: { value: 'from a' } })
    fireEvent.change(promptIn(paneB), { target: { value: 'from b' } })
    const buttonA = await waitFor(() => submitIn(paneA))
    const buttonB = await waitFor(() => submitIn(paneB))
    const clickA = vi.spyOn(buttonA, 'click').mockImplementation(() => undefined)
    const clickB = vi.spyOn(buttonB, 'click').mockImplementation(() => undefined)

    act(() => {
      promptIn(paneB).dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter',
        altKey: true,
        bubbles: true,
        cancelable: true,
      }))
    })

    expect(clickB).toHaveBeenCalledTimes(1)
    expect(clickA).not.toHaveBeenCalled()
  })

  it('makes the pane root programmatically focusable for scoped shortcuts', async () => {
    const { panes } = renderTwoPanes()
    await waitFor(() => expect(panes()).toHaveLength(2))

    for (const pane of panes()) {
      expect(pane.getAttribute('tabindex')).toBe('-1')
    }
  })

  it('leaves the page-mode root without a tabindex attribute', async () => {
    renderPane()
    const pane = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('[data-session-chat-pane]')
      if (!element) throw new Error('chat pane root is not rendered')
      return element
    })

    expect(pane.hasAttribute('tabindex')).toBe(false)
  })

  it('fills the available height when the session is not found', async () => {
    renderPane({}, sessionPageRoutes({
      sessionRespond: () => ({ status: 404, json: { name: 'SessionNotFoundError', message: 'Session not found' } }),
    }))

    const message = await screen.findByText('Session not found')
    const container = message.parentElement?.parentElement

    expect(container?.className).toContain('h-full')
    expect(container?.className).not.toContain('min-h-screen')
  })

  it('keeps another pane composer visible while one pane edits a message', async () => {
    useUIState.getState().setEditingMessageSessionId('session-a')
    const { panes } = renderTwoPanes()
    await waitFor(() => expect(panes()).toHaveLength(2))
    const [paneA, paneB] = panes()

    expect(paneA.querySelector('[data-testid="prompt-overlay"]')).toBeNull()
    await waitFor(() => expect(paneB.querySelector('[data-testid="prompt-overlay"]')).not.toBeNull())
  })
})
