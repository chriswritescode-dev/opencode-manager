import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import type {
  AgentInfo,
  PermissionRequest,
  SessionMessageAssistant,
  SessionMessageInfo,
} from '@opencode-manager/shared/opencode'
import type { JsonObject } from '@opencode-manager/shared/utils'
import { DEFAULT_STT_CONFIG } from '@/api/types/settings'
import { SessionPopupDialog } from '@/components/session/SessionPopupDialog'
import { KeyboardShortcutsProvider } from '@/contexts/KeyboardShortcutsContext'
import { useSettings } from '@/hooks/useSettings'
import { useVoiceConversationStore } from '@/stores/voiceConversationStore'
import { connectTestEventStream, renderWithProviders } from '@/test/render'
import { installAudioRecorder, installMatchMedia, installWindowSize } from '@/test/browserFakes'
import {
  makeForm,
  makeRepo,
  makeSession,
  makeSettingsResponse,
  makeUserMessage,
  makeUserPreferences,
} from '@/test/fixtures/api'
import {
  formCreated,
  formReplied,
  permissionAsked,
  permissionReplied,
  sessionCreated,
  sessionExecutionFailed,
  sessionExecutionStarted,
  sessionExecutionSucceeded,
} from '@/test/fixtures/events'
import type { FetchRoute, FetchRouteResult } from '@/test/fetchFake'

const repo = makeRepo({ id: 1, name: 'demo', fullPath: '/workspace/demo' })
const VIEWED_SESSION_ID = 'ses_viewed'
const BACKGROUND_SESSION_ID = 'ses_bg'
const PERMISSION_SESSION_ID = 'ses_perm'
const FAILED_SESSION_ID = 'ses_bg_fail'

const backgroundPermission: PermissionRequest = {
  id: 'perm-bg',
  sessionID: BACKGROUND_SESSION_ID,
  action: 'bash',
  resources: ['echo hello'],
  metadata: {},
}

const externalStt = {
  ...DEFAULT_STT_CONFIG,
  enabled: true,
  provider: 'external' as const,
  endpoint: 'https://api.openai.com',
  apiKey: 'test-key',
  model: 'whisper-1',
}

function sttSettings(enabled: boolean) {
  return makeSettingsResponse({
    preferences: makeUserPreferences({ stt: { ...externalStt, enabled } }),
  })
}

function makeSessions() {
  return {
    [BACKGROUND_SESSION_ID]: makeSession({
      id: BACKGROUND_SESSION_ID,
      title: 'Background work',
      location: { directory: repo.fullPath },
    }),
    [PERMISSION_SESSION_ID]: makeSession({
      id: PERMISSION_SESSION_ID,
      title: 'Permission work',
      location: { directory: repo.fullPath },
    }),
    [FAILED_SESSION_ID]: makeSession({
      id: FAILED_SESSION_ID,
      title: 'Failing work',
      location: { directory: repo.fullPath },
    }),
    [VIEWED_SESSION_ID]: makeSession({
      id: VIEWED_SESSION_ID,
      title: 'Viewed work',
      location: { directory: repo.fullPath },
    }),
  }
}

function assistantMessage(id: string, text: string): SessionMessageAssistant {
  return {
    id,
    type: 'assistant',
    agent: 'build',
    model: { providerID: 'anthropic', id: 'claude-sonnet-4-5' },
    content: [{ type: 'text', text }],
    time: { created: 1, completed: 2 },
  }
}

interface RouteOptions {
  settings?: ReturnType<typeof makeSettingsResponse>
  sessions?: Record<string, ReturnType<typeof makeSession>>
  messages?: Record<string, SessionMessageInfo[]>
  agents?: AgentInfo[]
  permissionReplyStatus?: number
  promptStatus?: number
  transcribedText?: string
}

function agent(overrides: Partial<AgentInfo> & { id: string }): AgentInfo {
  return {
    name: overrides.id,
    mode: 'subagent',
    hidden: false,
    request: { settings: {}, headers: {}, body: {} },
    permissions: [],
    ...overrides,
  }
}

function buildRoutes(options: RouteOptions = {}): FetchRoute[] {
  const sessions = options.sessions ?? makeSessions()
  const messages = options.messages ?? {}
  return [
    {
      method: 'GET',
      path: '/api/settings',
      respond: () => ({ json: options.settings ?? makeSettingsResponse() }),
    },
    { method: 'GET', path: '/api/repos', respond: () => ({ json: [repo] }) },
    { method: 'GET', path: '/api/opencode-servers', respond: () => ({ json: { servers: [] } }) },
    { method: 'GET', path: '/api/opencode/api/session/active', respond: () => ({ json: { data: {} } }) },
    { method: 'GET', path: '/api/opencode/api/permission/request', respond: () => ({ json: { data: [] } }) },
    { method: 'GET', path: '/api/opencode/api/form', respond: () => ({ json: { data: [] } }) },
    { method: 'GET', path: '/api/opencode/api/shell', respond: () => ({ json: { data: [] } }) },
    {
      method: 'GET',
      path: '/api/opencode/api/agent',
      respond: () => ({ json: { data: options.agents ?? [] } }),
    },
    {
      method: 'GET',
      path: '/api/opencode/api/session/:sessionId',
      respond: (_request, params) => {
        const session = sessions[params.sessionId]
        if (!session) return { status: 404, json: { error: 'Session not found' } }
        return { json: { data: session } }
      },
    },
    {
      method: 'GET',
      path: '/api/opencode/api/session/:sessionId/message',
      respond: (_request, params) => {
        const sessionMessages = messages[params.sessionId] ?? []
        return { json: { data: [...sessionMessages].reverse(), cursor: {} } }
      },
    },
    {
      method: 'POST',
      path: '/api/opencode/api/session/:sessionId/permission/:permissionId/reply',
      respond: () => ({ status: options.permissionReplyStatus ?? 204 }),
    },
    {
      method: 'POST',
      path: '/api/opencode/api/session/:sessionId/form/:formId/reply',
      respond: () => ({ status: 204 }),
    },
    {
      method: 'DELETE',
      path: '/api/opencode/api/session/:sessionId/form/:formId',
      respond: () => ({ status: 204 }),
    },
    {
      method: 'POST',
      path: '/api/stt/transcribe',
      respond: () => ({ json: { text: options.transcribedText ?? 'dictated words' } }),
    },
    {
      method: 'POST',
      path: '/api/opencode/api/session/:sessionId/prompt',
      respond: (_request, params) => {
        if (options.promptStatus !== undefined) {
          return { status: options.promptStatus, json: { error: 'Prompt failed' } }
        }
        return {
          json: {
            data: {
              id: 'inbox_1',
              sessionID: params.sessionId,
              type: 'user',
              time: { created: 1 },
              payload: { text: '' },
              delivery: 'queue',
            },
          },
        }
      },
    },
  ]
}

interface RenderPopupOptions {
  route?: string
  quietMs?: number
  routes?: FetchRoute[]
  ui?: ReactNode
}

function renderPopup(options: RenderPopupOptions = {}) {
  return renderWithProviders(
    <KeyboardShortcutsProvider>
      {options.ui}
      <SessionPopupDialog quietMs={options.quietMs ?? 50} />
    </KeyboardShortcutsProvider>,
    {
      route: options.route ?? `/repos/1/sessions/${VIEWED_SESSION_ID}`,
      events: true,
      fetchRoutes: options.routes ?? buildRoutes(),
    },
  )
}

function SettingsProbe() {
  const { preferences } = useSettings()
  return <span data-testid="popup-setting">{String(preferences?.backgroundSessionPopups ?? 'default')}</span>
}

function PopupFiltersProbe() {
  const { preferences } = useSettings()
  const filters = preferences?.backgroundSessionPopupFilters
  return <span data-testid="popup-filters">{filters ? JSON.stringify(filters) : 'none'}</span>
}

function NavigateToSessionButton({ to }: { to: string }) {
  const navigate = useNavigate()
  return <button onClick={() => navigate(to)}>Leave session</button>
}

function createDeferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((next) => {
    resolve = next
  })
  return { promise, resolve }
}

async function pushEvents(
  eventStream: { message: (event: JsonObject) => void } | undefined,
  ...events: JsonObject[]
) {
  await act(async () => {
    for (const event of events) eventStream?.message(event)
  })
}

async function waitForQuiet(ms = 400) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

async function dictate(user: ReturnType<typeof userEvent.setup>, button: HTMLElement) {
  await user.click(button)
  await waitFor(() => {
    expect(button).toBeEnabled()
    expect(button).toHaveAttribute('aria-pressed', 'true')
  })
  await user.click(button)
}

afterEach(() => {
  useVoiceConversationStore.setState({ activeVoiceCount: 0 })
})

describe('SessionPopupDialog', () => {
  it('renders a background question on desktop and submits the reply', async () => {
    const form = makeForm({ id: 'form-bg', sessionID: BACKGROUND_SESSION_ID, title: 'Continue deploy?' })
    const { eventStream, fetchFake } = renderPopup()
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, formCreated(form, { directory: repo.fullPath }))

    expect(await screen.findByText('Continue deploy?')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveClass('rounded-xl')
    expect(screen.getByText('demo · Background work')).toBeInTheDocument()

    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Yes' }))
    await user.click(screen.getByRole('button', { name: 'Submit' }))

    await waitFor(() => {
      expect(
        fetchFake.lastRequest('POST', `/api/opencode/api/session/${BACKGROUND_SESSION_ID}/form/form-bg/reply`)?.body,
      ).toEqual({ answer: { q0: 'Yes' } })
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('renders a finished session preview and sends an inline reply', async () => {
    const messages: SessionMessageInfo[] = [
      makeUserMessage({ id: 'msg_1', text: 'Finish the task' }),
      assistantMessage('msg_2', 'Old reply'),
      assistantMessage('msg_3', '<think>internal reasoning</think>'),
      assistantMessage('msg_4', '**All done** with the fix'),
    ]
    const { eventStream, fetchFake } = renderPopup({
      routes: buildRoutes({ messages: { [BACKGROUND_SESSION_ID]: messages } }),
    })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, sessionExecutionSucceeded(BACKGROUND_SESSION_ID, { directory: repo.fullPath }))

    expect(await screen.findByText('Session finished', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(await screen.findByText('All done')).toBeInTheDocument()
    expect(screen.queryByText('Old reply')).not.toBeInTheDocument()

    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Reply to session'), 'Please continue')
    await user.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => {
      expect(
        fetchFake.lastRequest('POST', `/api/opencode/api/session/${BACKGROUND_SESSION_ID}/prompt`)?.body,
      ).toMatchObject({ text: 'Please continue' })
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('dictates into the finished-session reply draft on desktop and sends it', async () => {
    installAudioRecorder()
    const { eventStream, fetchFake } = renderPopup({
      routes: buildRoutes({
        settings: sttSettings(true),
        transcribedText: 'dictated reply',
        messages: { [BACKGROUND_SESSION_ID]: [assistantMessage('msg_1', 'Done')] },
      }),
    })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, sessionExecutionSucceeded(BACKGROUND_SESSION_ID, { directory: repo.fullPath }))

    expect(await screen.findByText('Session finished', {}, { timeout: 3000 })).toBeInTheDocument()
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Reply to session'), 'Existing')
    await dictate(user, screen.getByRole('button', { name: 'Dictate into field' }))

    const reply = screen.getByLabelText('Reply to session')
    await waitFor(() => expect(reply).toHaveValue('Existing dictated reply'))
    await user.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => {
      expect(
        fetchFake.lastRequest('POST', `/api/opencode/api/session/${BACKGROUND_SESSION_ID}/prompt`)?.body,
      ).toMatchObject({ text: 'Existing dictated reply' })
    })
  })

  it('dictates into the finished-session reply draft on mobile', async () => {
    installWindowSize(500)
    installMatchMedia(true)
    installAudioRecorder()
    const { eventStream } = renderPopup({
      routes: buildRoutes({
        settings: sttSettings(true),
        transcribedText: 'mobile dictated reply',
        messages: { [BACKGROUND_SESSION_ID]: [assistantMessage('msg_1', 'Mobile done')] },
      }),
    })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, sessionExecutionSucceeded(BACKGROUND_SESSION_ID, { directory: repo.fullPath }))

    expect(await screen.findByText('Mobile done', {}, { timeout: 3000 })).toBeInTheDocument()
    const mic = await screen.findByRole('button', { name: 'Start dictation' })
    act(() => {
      fireEvent.pointerDown(mic, { clientX: 120, clientY: 200, pointerId: 1 })
    })
    expect(mic).toBeEnabled()
    expect(mic).toHaveAttribute('aria-pressed', 'true')
    act(() => {
      fireEvent.pointerUp(mic, { clientX: 120, clientY: 200, pointerId: 1 })
    })
    expect(await screen.findByTestId('dictation-scope-bar')).toBeInTheDocument()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    fireEvent.click(screen.getByRole('button', { name: 'Stop dictation and insert text' }))

    await waitFor(() => expect(screen.getByLabelText('Reply to session')).toHaveValue('mobile dictated reply'))
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  })

  it('sends dictated text directly via Send dictation on mobile', async () => {
    installWindowSize(500)
    installMatchMedia(true)
    installAudioRecorder()
    const { eventStream, fetchFake } = renderPopup({
      routes: buildRoutes({
        settings: sttSettings(true),
        transcribedText: 'direct dictated reply',
        messages: { [BACKGROUND_SESSION_ID]: [assistantMessage('msg_1', 'Mobile done')] },
      }),
    })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, sessionExecutionSucceeded(BACKGROUND_SESSION_ID, { directory: repo.fullPath }))

    expect(await screen.findByText('Mobile done', {}, { timeout: 3000 })).toBeInTheDocument()
    const mic = await screen.findByRole('button', { name: 'Start dictation' })
    act(() => {
      fireEvent.pointerDown(mic, { clientX: 120, clientY: 200, pointerId: 1 })
      fireEvent.pointerUp(mic, { clientX: 120, clientY: 200, pointerId: 1 })
    })
    expect(await screen.findByTestId('dictation-scope-bar')).toBeInTheDocument()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send dictation' }))

    await waitFor(() => {
      expect(
        fetchFake.lastRequest('POST', `/api/opencode/api/session/${BACKGROUND_SESSION_ID}/prompt`)?.body,
      ).toMatchObject({ text: 'direct dictated reply' })
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('uses a taller mobile sheet with non-wrapping header and permission actions', async () => {
    installWindowSize(500)
    installMatchMedia(true)
    const { eventStream } = renderPopup()
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, permissionAsked(backgroundPermission, { directory: repo.fullPath }))

    expect(await screen.findByText('Allow bash?')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveClass('max-h-[calc(100dvh-env(safe-area-inset-top)-0.5rem)]')
    const deny = screen.getByRole('button', { name: 'Deny' })
    const allowOnce = screen.getByRole('button', { name: 'Allow Once' })
    expect(deny.parentElement).toHaveClass('flex-nowrap')
    expect(deny).toHaveClass('whitespace-nowrap')
    expect(allowOnce).toHaveClass('whitespace-nowrap')
    const openSession = screen.getByRole('button', { name: 'Open session' })
    const dismiss = screen.getByRole('button', { name: 'Dismiss' })
    expect(openSession).toHaveClass('whitespace-nowrap')
    const actionsRow = openSession.parentElement
    expect(actionsRow).toHaveClass('flex-nowrap')
    expect(actionsRow).toContainElement(dismiss)
    expect(actionsRow?.parentElement).toHaveClass('flex-nowrap')
  })

  it('dictates into the permission denial reason and sends it with the deny reply', async () => {
    installAudioRecorder()
    const { eventStream, fetchFake } = renderPopup({
      routes: buildRoutes({
        settings: sttSettings(true),
        transcribedText: 'not safe',
      }),
    })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, permissionAsked(backgroundPermission, { directory: repo.fullPath }))

    expect(await screen.findByText('Permission Request')).toBeInTheDocument()
    const user = userEvent.setup()
    await dictate(user, screen.getByRole('button', { name: 'Dictate into field' }))

    const reason = screen.getByLabelText('Reason (optional)')
    await waitFor(() => expect(reason).toHaveValue('not safe'))
    await user.click(screen.getByRole('button', { name: 'Deny' }))

    await waitFor(() => {
      expect(
        fetchFake.lastRequest('POST', `/api/opencode/api/session/${BACKGROUND_SESSION_ID}/permission/perm-bg/reply`)?.body,
      ).toEqual({ decision: 'reject', message: 'not safe' })
    })
  })

  it('hides dictation when speech-to-text is disabled', async () => {
    installAudioRecorder()
    const { eventStream } = renderPopup({
      routes: buildRoutes({
        settings: sttSettings(false),
        messages: { [BACKGROUND_SESSION_ID]: [assistantMessage('msg_1', 'Done')] },
      }),
    })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, sessionExecutionSucceeded(BACKGROUND_SESSION_ID, { directory: repo.fullPath }))

    expect(await screen.findByText('Session finished', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Dictate into field' })).not.toBeInTheDocument()
  })

  it('hides mobile dictation when speech-to-text is disabled', async () => {
    installWindowSize(500)
    installMatchMedia(true)
    installAudioRecorder()
    const { eventStream } = renderPopup({
      routes: buildRoutes({
        settings: sttSettings(false),
        messages: { [BACKGROUND_SESSION_ID]: [assistantMessage('msg_1', 'Done')] },
      }),
    })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, sessionExecutionSucceeded(BACKGROUND_SESSION_ID, { directory: repo.fullPath }))

    expect(await screen.findByText('Done', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start dictation' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument()
  })

  it('shows the error banner for a failed session', async () => {
    const { eventStream } = renderPopup({
      routes: buildRoutes({ messages: { [FAILED_SESSION_ID]: [] } }),
    })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, sessionExecutionFailed(FAILED_SESSION_ID, 'Pipeline broke', { directory: repo.fullPath }))

    expect(await screen.findByText('Session failed', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(await screen.findByText('Pipeline broke')).toBeInTheDocument()
    expect(await screen.findByText('No message text')).toBeInTheDocument()
  })

  it('shows a permission ahead of a finished session with a more badge and then advances', async () => {
    const permission = { ...backgroundPermission, sessionID: PERMISSION_SESSION_ID }
    const { eventStream, fetchFake } = renderPopup({
      routes: buildRoutes({
        messages: {
          [BACKGROUND_SESSION_ID]: [assistantMessage('msg_1', 'Background task finished')],
        },
      }),
    })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, permissionAsked(permission, { directory: repo.fullPath }))

    expect(await screen.findByText('Permission Request')).toBeInTheDocument()

    await pushEvents(eventStream, sessionExecutionSucceeded(BACKGROUND_SESSION_ID, { directory: repo.fullPath }))

    expect(await screen.findByText('+1 more', {}, { timeout: 3000 })).toBeInTheDocument()

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Allow Once' }))

    await waitFor(() => {
      expect(
        fetchFake.lastRequest('POST', `/api/opencode/api/session/${PERMISSION_SESSION_ID}/permission/perm-bg/reply`)?.body,
      ).toEqual({ decision: 'once' })
    })
    expect(await screen.findByRole('heading', { name: 'Session finished' }, { timeout: 3000 })).toBeInTheDocument()
    expect(await screen.findByText('Background task finished')).toBeInTheDocument()
  })

  it('renders background permission, question, and finished popups inside a BottomSheet on mobile', async () => {
    installWindowSize(500)
    installMatchMedia(true)
    const form = makeForm({ id: 'form-mobile', sessionID: BACKGROUND_SESSION_ID, title: 'Mobile question' })
    const { eventStream } = renderPopup({
      routes: buildRoutes({
        messages: {
          [BACKGROUND_SESSION_ID]: [assistantMessage('msg_1', 'Mobile result')],
        },
      }),
    })
    await connectTestEventStream(eventStream)
    const user = userEvent.setup()

    await pushEvents(eventStream, permissionAsked(backgroundPermission, { directory: repo.fullPath }))
    expect(await screen.findByText('Allow bash?')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveClass('bottom-0')
    expect(screen.getByRole('dialog')).not.toHaveClass('rounded-xl')
    await user.click(screen.getByRole('button', { name: 'Deny' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await pushEvents(eventStream, formCreated(form, { directory: repo.fullPath }))
    expect(await screen.findByRole('button', { name: 'Submit' })).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveClass('bottom-0')
    await user.click(await screen.findByRole('button', { name: 'Yes' }))
    await user.click(screen.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await pushEvents(eventStream, sessionExecutionSucceeded(BACKGROUND_SESSION_ID, { directory: repo.fullPath }))
    expect(await screen.findByText('Mobile result', {}, { timeout: 3000 })).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveClass('bottom-0')
    await user.click(screen.getByRole('button', { name: 'Dismiss' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    const viewedPermission: PermissionRequest = {
      id: 'perm-viewed-mobile',
      sessionID: VIEWED_SESSION_ID,
      action: 'bash',
      resources: ['echo viewed'],
      metadata: {},
    }
    await pushEvents(eventStream, permissionAsked(viewedPermission, { directory: repo.fullPath }))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('Permission Request')).not.toBeInTheDocument()
  })

  it('renders the viewed-session permission dialog on desktop', async () => {
    const viewedPermission: PermissionRequest = {
      id: 'perm-viewed-desktop',
      sessionID: VIEWED_SESSION_ID,
      action: 'bash',
      resources: ['echo viewed'],
      metadata: {},
    }
    const { eventStream } = renderPopup()
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, permissionAsked(viewedPermission, { directory: repo.fullPath }))

    expect(await screen.findByText('Permission Request')).toBeInTheDocument()
    expect(await screen.findByText(/Viewed work/)).toBeInTheDocument()
  })

  it('waits for mobile input blur before opening a background popup', async () => {
    installWindowSize(500)
    installMatchMedia(true)
    const { eventStream } = renderPopup({ ui: <textarea aria-label="Composer" /> })
    await connectTestEventStream(eventStream)
    const composer = screen.getByLabelText('Composer')
    act(() => composer.focus())

    await pushEvents(eventStream, permissionAsked(backgroundPermission, { directory: repo.fullPath }))
    expect(screen.queryByText('Permission Request')).not.toBeInTheDocument()

    act(() => composer.blur())
    expect(await screen.findByText('Allow bash?')).toBeInTheDocument()
  })

  it('waits for voice to end before opening a background popup', async () => {
    installWindowSize(500)
    installMatchMedia(true)
    act(() => useVoiceConversationStore.setState({ activeVoiceCount: 1 }))
    const { eventStream } = renderPopup()
    await connectTestEventStream(eventStream)

    await pushEvents(eventStream, permissionAsked(backgroundPermission, { directory: repo.fullPath }))
    expect(screen.queryByText('Permission Request')).not.toBeInTheDocument()

    act(() => useVoiceConversationStore.setState({ activeVoiceCount: 0 }))
    expect(await screen.findByText('Allow bash?')).toBeInTheDocument()
  })

  it('does not open background popups when the preference is disabled', async () => {
    const settings = makeSettingsResponse({
      preferences: makeUserPreferences({ backgroundSessionPopups: false }),
    })
    const { eventStream } = renderPopup({
      routes: buildRoutes({ settings }),
      ui: <SettingsProbe />,
    })
    await waitFor(() => expect(screen.getByTestId('popup-setting')).toHaveTextContent('false'))
    await connectTestEventStream(eventStream)
    await pushEvents(
      eventStream,
      permissionAsked(backgroundPermission, { directory: repo.fullPath }),
      sessionExecutionSucceeded(BACKGROUND_SESSION_ID, { directory: repo.fullPath }),
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 650))
    })

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('Permission Request')).not.toBeInTheDocument()
    expect(screen.queryByText('Session finished')).not.toBeInTheDocument()
  })

  it('opens a finished popup for a Loop-titled session when no custom filters are set', async () => {
    const loopID = 'ses_loop'
    const { eventStream, fetchFake } = renderPopup({
      routes: buildRoutes({
        sessions: {
          ...makeSessions(),
          [loopID]: makeSession({
            id: loopID,
            title: 'Loop: ship-feature (1/3)',
            location: { directory: repo.fullPath },
          }),
        },
      }),
    })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, sessionExecutionSucceeded(loopID, { directory: repo.fullPath }))
    await waitFor(() => {
      expect(fetchFake.findRequests('GET', `/api/opencode/api/session/${loopID}`).length).toBeGreaterThanOrEqual(1)
    })

    expect(await screen.findByText('Session finished', {}, { timeout: 3000 })).toBeInTheDocument()
  })

  it('opens a finished popup for a projectmd metadata session when no custom filters are set', async () => {
    const metadataID = 'ses_projectmd_metadata'
    const { eventStream, fetchFake } = renderPopup({
      routes: buildRoutes({
        sessions: {
          ...makeSessions(),
          [metadataID]: makeSession({
            id: metadataID,
            title: 'Close task',
            metadata: { 'projectmd.closer': { taskId: 't1' } },
            location: { directory: repo.fullPath },
          }),
        },
      }),
    })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, sessionExecutionSucceeded(metadataID, { directory: repo.fullPath }))
    await waitFor(() => {
      expect(fetchFake.findRequests('GET', `/api/opencode/api/session/${metadataID}`).length).toBeGreaterThanOrEqual(1)
    })

    expect(await screen.findByText('Session finished', {}, { timeout: 3000 })).toBeInTheDocument()
  })

  it('suppresses matching finished popups when backgroundSessionPopupFilters are configured', async () => {
    const settings = makeSettingsResponse({
      preferences: makeUserPreferences({
        backgroundSessionPopupFilters: {
          titlePrefixes: ['Loop:'],
          agents: ['pmd-*'],
          metadataKeys: ['projectmd.*'],
        },
      }),
    })
    const filteredTitleID = 'ses_filtered_title'
    const filteredAgentID = 'ses_filtered_agent'
    const filteredMetadataID = 'ses_filtered_metadata'
    const allowedID = 'ses_allowed'
    const { eventStream, fetchFake } = renderPopup({
      routes: buildRoutes({
        settings,
        sessions: {
          ...makeSessions(),
          [filteredTitleID]: makeSession({
            id: filteredTitleID,
            title: 'Loop: ship-feature (1/3)',
            location: { directory: repo.fullPath },
          }),
          [filteredAgentID]: makeSession({
            id: filteredAgentID,
            title: 'Validate task',
            agent: 'pmd-validator',
            location: { directory: repo.fullPath },
          }),
          [filteredMetadataID]: makeSession({
            id: filteredMetadataID,
            title: 'Close task',
            metadata: { 'projectmd.closer': { taskId: 't1' } },
            location: { directory: repo.fullPath },
          }),
          [allowedID]: makeSession({
            id: allowedID,
            title: 'Allowed work',
            location: { directory: repo.fullPath },
          }),
        },
      }),
      ui: <PopupFiltersProbe />,
    })
    await waitFor(() => expect(screen.getByTestId('popup-filters')).toHaveTextContent('Loop:'))
    await connectTestEventStream(eventStream)
    await pushEvents(
      eventStream,
      sessionExecutionSucceeded(filteredTitleID, { directory: repo.fullPath }),
      sessionExecutionSucceeded(filteredAgentID, { directory: repo.fullPath }),
      sessionExecutionSucceeded(filteredMetadataID, { directory: repo.fullPath }),
    )
    await waitFor(() => {
      expect(fetchFake.findRequests('GET', `/api/opencode/api/session/${filteredTitleID}`).length).toBeGreaterThanOrEqual(1)
      expect(fetchFake.findRequests('GET', `/api/opencode/api/session/${filteredAgentID}`).length).toBeGreaterThanOrEqual(1)
      expect(fetchFake.findRequests('GET', `/api/opencode/api/session/${filteredMetadataID}`).length).toBeGreaterThanOrEqual(1)
    })
    await waitForQuiet()

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('Session finished')).not.toBeInTheDocument()

    await pushEvents(eventStream, sessionExecutionSucceeded(allowedID, { directory: repo.fullPath }))
    expect(await screen.findByText('Session finished', {}, { timeout: 3000 })).toBeInTheDocument()
  })

  it('suppresses finished popups for generic automation and unattended metadata automatically', async () => {
    const automationID = 'ses_automation'
    const unattendedID = 'ses_unattended'
    const { eventStream, fetchFake } = renderPopup({
      routes: buildRoutes({
        sessions: {
          ...makeSessions(),
          [automationID]: makeSession({
            id: automationID,
            title: 'Automation work',
            metadata: { automation: 'nightly' },
            location: { directory: repo.fullPath },
          }),
          [unattendedID]: makeSession({
            id: unattendedID,
            title: 'Unattended work',
            metadata: { unattended: true },
            location: { directory: repo.fullPath },
          }),
        },
      }),
    })
    await connectTestEventStream(eventStream)
    await pushEvents(
      eventStream,
      sessionExecutionSucceeded(automationID, { directory: repo.fullPath }),
      sessionExecutionSucceeded(unattendedID, { directory: repo.fullPath }),
    )
    await waitFor(() => {
      expect(fetchFake.findRequests('GET', `/api/opencode/api/session/${automationID}`).length).toBeGreaterThanOrEqual(1)
      expect(fetchFake.findRequests('GET', `/api/opencode/api/session/${unattendedID}`).length).toBeGreaterThanOrEqual(1)
    })
    await waitForQuiet()

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('Session finished')).not.toBeInTheDocument()
  })

  it('excludes hidden agents but opens a finished popup for a visible primary agent', async () => {
    const hiddenID = 'ses_hidden_agent'
    const visibleID = 'ses_visible_agent'
    const { eventStream, fetchFake } = renderPopup({
      routes: buildRoutes({
        agents: [
          agent({ id: 'internal-worker', name: 'Internal Worker' }),
          agent({ id: 'build', name: 'Build', mode: 'primary' }),
        ],
        sessions: {
          ...makeSessions(),
          [hiddenID]: makeSession({
            id: hiddenID,
            title: 'Internal work',
            agent: 'internal-worker',
            location: { directory: repo.fullPath },
          }),
          [visibleID]: makeSession({
            id: visibleID,
            title: 'Visible work',
            agent: 'build',
            location: { directory: repo.fullPath },
          }),
        },
      }),
    })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, sessionExecutionSucceeded(hiddenID, { directory: repo.fullPath }))
    await waitFor(() => {
      expect(fetchFake.findRequests('GET', '/api/opencode/api/agent')).toHaveLength(1)
    })
    await waitForQuiet()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('Session finished')).not.toBeInTheDocument()

    await pushEvents(eventStream, sessionExecutionSucceeded(visibleID, { directory: repo.fullPath }))
    expect(await screen.findByText('Session finished', {}, { timeout: 3000 })).toBeInTheDocument()
  })

  it('cancels a stale finished popup when the session starts while the check is in flight', async () => {
    const raceID = 'ses_race'
    const raceSession = makeSession({
      id: raceID,
      title: 'Race work',
      location: { directory: repo.fullPath },
    })
    let releaseSession!: () => void
    const sessionGate = new Promise<void>((resolve) => {
      releaseSession = resolve
    })
    const routes = buildRoutes({
      sessions: { ...makeSessions(), [raceID]: raceSession },
    })
    routes.unshift({
      method: 'GET',
      path: new RegExp(`^/api/opencode/api/session/${raceID}$`),
      respond: async () => {
        await sessionGate
        return { json: { data: raceSession } }
      },
    })
    const { eventStream, fetchFake } = renderPopup({ routes })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, sessionExecutionSucceeded(raceID, { directory: repo.fullPath }))
    await waitFor(() => {
      expect(fetchFake.findRequests('GET', `/api/opencode/api/session/${raceID}`).length).toBeGreaterThanOrEqual(1)
    })
    await pushEvents(eventStream, sessionExecutionStarted(raceID, { directory: repo.fullPath }))
    releaseSession()
    await waitForQuiet()

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('Session finished')).not.toBeInTheDocument()
  })

  it('does not drop a root finished popup when a child session event arrives during the finish check', async () => {
    const rootID = BACKGROUND_SESSION_ID
    const childID = 'ses_child_race'
    const sessions = makeSessions()
    const rootSession = sessions[rootID]
    const sessionGate = createDeferred<FetchRouteResult>()
    const routes: FetchRoute[] = [
      {
        method: 'GET',
        path: new RegExp(`^/api/opencode/api/session/${rootID}$`),
        respond: () => sessionGate.promise,
      },
      ...buildRoutes({
        sessions: {
          ...sessions,
          [childID]: makeSession({
            id: childID,
            title: 'Child race',
            parentID: rootID,
            location: { directory: repo.fullPath },
          }),
        },
      }),
    ]
    const { eventStream, fetchFake } = renderPopup({ routes })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, sessionExecutionSucceeded(rootID, { directory: repo.fullPath }))
    await waitFor(() => {
      expect(fetchFake.findRequests('GET', `/api/opencode/api/session/${rootID}`).length).toBeGreaterThanOrEqual(1)
    })

    await pushEvents(
      eventStream,
      sessionCreated(childID, { directory: repo.fullPath }, { parentID: rootID }),
      sessionExecutionStarted(childID, { directory: repo.fullPath }),
      sessionExecutionSucceeded(childID, { directory: repo.fullPath }),
    )
    sessionGate.resolve({ json: { data: rootSession } })

    expect(await screen.findByText('Session finished', {}, { timeout: 3000 })).toBeInTheDocument()
  })

  it('does not show a popup or toast while settings load when background session popups are disabled', async () => {
    const settings = makeSettingsResponse({
      preferences: makeUserPreferences({ backgroundSessionPopups: false }),
    })
    const settingsGate = createDeferred<FetchRouteResult>()
    const routes: FetchRoute[] = [
      {
        method: 'GET',
        path: '/api/settings',
        respond: () => settingsGate.promise,
      },
      ...buildRoutes({ settings }),
    ]
    const { eventStream, fetchFake } = renderPopup({ routes })
    await connectTestEventStream(eventStream)
    await waitFor(() => {
      expect(fetchFake.findRequests('GET', '/api/settings').length).toBeGreaterThanOrEqual(1)
    })

    await pushEvents(eventStream, permissionAsked(backgroundPermission, { directory: repo.fullPath }))
    await waitForQuiet(200)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('Permission needed')).not.toBeInTheDocument()

    settingsGate.resolve({ json: settings })
    await waitForQuiet(300)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('Permission needed')).not.toBeInTheDocument()
  })

  it('collapses a custom answer on Escape before dismissing the question popup', async () => {
    const form = makeForm({
      id: 'form-custom-popup',
      sessionID: BACKGROUND_SESSION_ID,
      title: 'Pick an environment',
      fields: [
        {
          key: 'q0',
          title: 'Environment',
          type: 'string',
          custom: true,
          options: [{ value: 'staging', label: 'Staging' }],
        },
      ],
    })
    const { eventStream } = renderPopup()
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, formCreated(form, { directory: repo.fullPath }))
    expect(await screen.findByText('Pick an environment')).toBeInTheDocument()

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Other...' }))
    expect(screen.getByLabelText('Other answer for Environment')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(screen.queryByLabelText('Other answer for Environment')).not.toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('closes background permission and form popups when resolved remotely', async () => {
    const form = makeForm({ id: 'form-remote', sessionID: BACKGROUND_SESSION_ID, title: 'Remote question' })
    const { eventStream } = renderPopup()
    await connectTestEventStream(eventStream)

    await pushEvents(eventStream, permissionAsked(backgroundPermission, { directory: repo.fullPath }))
    expect(await screen.findByText('Permission Request')).toBeInTheDocument()

    await pushEvents(
      eventStream,
      permissionReplied(BACKGROUND_SESSION_ID, backgroundPermission.id, 'once', { directory: repo.fullPath }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await pushEvents(eventStream, formCreated(form, { directory: repo.fullPath }))
    expect(await screen.findByText('Remote question')).toBeInTheDocument()

    await pushEvents(
      eventStream,
      formReplied(form.id, BACKGROUND_SESSION_ID, { q0: 'Yes' }, { directory: repo.fullPath }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('does not show a blocked toast when advancing to the next pending permission', async () => {
    const firstPermission: PermissionRequest = {
      ...backgroundPermission,
      id: 'perm-first',
      resources: ['echo first'],
    }
    const secondPermission: PermissionRequest = {
      ...backgroundPermission,
      id: 'perm-second',
      resources: ['echo second'],
    }
    const { eventStream } = renderPopup()
    await connectTestEventStream(eventStream)
    await pushEvents(
      eventStream,
      permissionAsked(firstPermission, { directory: repo.fullPath }),
      permissionAsked(secondPermission, { directory: repo.fullPath }),
    )

    expect(await screen.findByText('echo first')).toBeInTheDocument()
    expect(screen.queryByText('Permission needed')).not.toBeInTheDocument()

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Deny' }))

    expect(await screen.findByText('echo second')).toBeInTheDocument()
    expect(screen.queryByText('Permission needed')).not.toBeInTheDocument()
  })

  it('re-presents pending popups when the setting is switched off and on', async () => {
    const { eventStream, queryClient } = renderPopup({ ui: <SettingsProbe /> })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, permissionAsked(backgroundPermission, { directory: repo.fullPath }))
    expect(await screen.findByText('Permission Request')).toBeInTheDocument()

    act(() => {
      queryClient.setQueryData(['settings', 'default'], makeSettingsResponse({
        preferences: makeUserPreferences({ backgroundSessionPopups: false }),
      }))
    })
    await waitFor(() => expect(screen.queryByText('Permission Request')).not.toBeInTheDocument())

    act(() => {
      queryClient.setQueryData(['settings', 'default'], makeSettingsResponse({
        preferences: makeUserPreferences({ backgroundSessionPopups: true }),
      }))
    })
    expect(await screen.findByText('Permission Request')).toBeInTheDocument()
  })

  it('presents pending popups after leaving the session that owns them', async () => {
    installWindowSize(500)
    installMatchMedia(true)
    const viewedPermission: PermissionRequest = {
      id: 'perm-viewed-popup',
      sessionID: VIEWED_SESSION_ID,
      action: 'bash',
      resources: ['echo viewed'],
      metadata: {},
    }
    const { eventStream } = renderPopup({
      ui: <NavigateToSessionButton to={`/repos/1/sessions/${BACKGROUND_SESSION_ID}`} />,
    })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, permissionAsked(viewedPermission, { directory: repo.fullPath }))

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(screen.queryByText('Permission Request')).not.toBeInTheDocument()

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Leave session' }))

    expect(await screen.findByText('Allow bash?')).toBeInTheDocument()
  })

  it('updates a popup to the parent title and subagent chip when ancestry resolves later', async () => {
    const childSessionID = 'ses_child'
    const parentSessionID = 'ses_parent'
    const childSession = makeSession({
      id: childSessionID,
      title: 'Child task',
      parentID: parentSessionID,
      location: { directory: repo.fullPath },
    })
    const parentSession = makeSession({
      id: parentSessionID,
      title: 'Parent task',
      location: { directory: repo.fullPath },
    })
    const childPermission: PermissionRequest = {
      id: 'perm-child',
      sessionID: childSessionID,
      action: 'bash',
      resources: ['echo child'],
      metadata: {},
    }
    const deferred = createDeferred<FetchRouteResult>()
    const routes: FetchRoute[] = [
      {
        method: 'GET',
        path: `/api/opencode/api/session/${childSessionID}`,
        respond: () => deferred.promise,
      },
      ...buildRoutes({
        sessions: {
          ...makeSessions(),
          [childSessionID]: childSession,
          [parentSessionID]: parentSession,
        },
      }),
    ]
    const { eventStream } = renderPopup({ routes })
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, permissionAsked(childPermission, { directory: repo.fullPath }))
    expect(await screen.findByText('Permission Request')).toBeInTheDocument()

    await act(async () => {
      deferred.resolve({ json: { data: childSession } })
      await deferred.promise
    })

    expect(await screen.findByText('demo · Parent task')).toBeInTheDocument()
    expect(await screen.findByText('Child task')).toBeInTheDocument()
  })

  it('keeps an open mobile popup when dictation starts', async () => {
    installWindowSize(500)
    installMatchMedia(true)
    const { eventStream } = renderPopup()
    await connectTestEventStream(eventStream)
    await pushEvents(eventStream, permissionAsked(backgroundPermission, { directory: repo.fullPath }))
    expect(await screen.findByText('Allow bash?')).toBeInTheDocument()

    act(() => useVoiceConversationStore.setState({ activeVoiceCount: 1 }))

    expect(screen.getByText('Allow bash?')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
