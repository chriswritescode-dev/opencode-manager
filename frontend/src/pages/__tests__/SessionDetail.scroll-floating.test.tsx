import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { useUIState } from '@/stores/uiStateStore'
import {
  installElementScrollMetrics,
  installMatchMedia,
  installResizeObserver,
  installSpeechSynthesis,
  installWindowSize,
} from '@/test/browserFakes'
import { makeSettingsResponse, makeUserMessage, makeUserPreferences } from '@/test/fixtures/api'
import { promptTextarea } from '@/test/promptInput'
import { renderSessionPage } from '@/test/sessionPage'
import { DEFAULT_TTS_CONFIG } from '@opencode-manager/shared/schemas'
import type { SessionMessageAssistant } from '@opencode-manager/shared/opencode'
import type { ElementScrollMetricsFake, ResizeObserverFake } from '@/test/browserFakes'
import type { FetchRouteResult } from '@/test/fetchFake'

const TRANSCRIPT_SCROLL_HEIGHT = 1000
const TRANSCRIPT_VIEWPORT_HEIGHT = 300
const TRANSCRIPT_SCROLLED_UP_POSITION = 300
const PROMPT_OVERLAY_HEIGHT = 140
const PROMPT_OVERLAY_CLEARANCE_PX = 16

async function waitForComposer() {
  await screen.findByTestId('prompt-overlay')
  await waitFor(() => {
    expect(document.querySelector('[data-prompt-input]')).not.toBeNull()
  })
}

function transcriptContainer() {
  return screen.getByTestId('session-message-scroll')
}

function paddingBottom() {
  return transcriptContainer().style.paddingBottom
}

function stopButton() {
  return screen.getByTitle('Stop')
}

const VIEWPORTS = [
  { name: 'mobile', width: 480 },
  { name: 'desktop', width: 900 },
]

let scrollMetrics: ElementScrollMetricsFake
let resizeObserver: ResizeObserverFake

function transcriptScrollTop() {
  return scrollMetrics.getScrollTop(transcriptContainer())
}

function scrollUpInTranscript() {
  scrollMetrics.setScrollTop(transcriptContainer(), TRANSCRIPT_SCROLLED_UP_POSITION)
  fireEvent.wheel(transcriptContainer(), { deltaY: -200 })
}

describe('SessionDetail scroll and composer affordances', () => {
  beforeEach(() => {
    installMatchMedia(false)
    resizeObserver = installResizeObserver()
    scrollMetrics = installElementScrollMetrics({
      scrollHeight: TRANSCRIPT_SCROLL_HEIGHT,
      clientHeight: TRANSCRIPT_VIEWPORT_HEIGHT,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    { name: 'mobile', width: 480 },
    { name: 'desktop', width: 900 },
  ])('shows jump to latest after scrolling up on $name', async ({ width }) => {
    installWindowSize(width)
    renderSessionPage()
    await waitForComposer()

    scrollUpInTranscript()

    expect(screen.getByRole('button', { name: 'Back to latest' })).toBeInTheDocument()
  })

  it('shows jump to latest after a plain scrollbar scroll event', async () => {
    renderSessionPage()
    await waitForComposer()

    scrollMetrics.setScrollTop(transcriptContainer(), TRANSCRIPT_SCROLLED_UP_POSITION)
    fireEvent.scroll(transcriptContainer())

    expect(screen.getByRole('button', { name: 'Back to latest' })).toBeInTheDocument()
  })

  it('keeps jump to latest visible while the composer has content', async () => {
    renderSessionPage()
    await waitForComposer()

    fireEvent.change(promptTextarea(), { target: { value: 'hello' } })
    scrollUpInTranscript()

    expect(await screen.findByRole('button', { name: 'Clear' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back to latest' })).toBeInTheDocument()
  })

  it('hides jump to latest while the transcript is at the bottom', async () => {
    renderSessionPage()
    await waitForComposer()
    scrollMetrics.setScrollTop(transcriptContainer(), TRANSCRIPT_SCROLL_HEIGHT)

    expect(screen.queryByRole('button', { name: 'Back to latest' })).not.toBeInTheDocument()
  })

  it('scrolls the transcript back to the bottom when jump to latest is clicked', async () => {
    renderSessionPage()
    await waitForComposer()
    scrollUpInTranscript()

    fireEvent.click(screen.getByRole('button', { name: 'Back to latest' }))

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Back to latest' })).not.toBeInTheDocument()
    })
    expect(transcriptScrollTop()).toBe(TRANSCRIPT_SCROLL_HEIGHT)
  })

  it.each([
    { name: 'shows the clear button for composer content while the session is idle', activeSessions: [], clears: true },
    { name: 'hides the clear button for composer content while the session is active', activeSessions: ['session-1'], clears: false },
  ])('$name', async ({ activeSessions, clears }) => {
    renderSessionPage({ activeSessions })
    await waitForComposer()

    fireEvent.change(promptTextarea(), { target: { value: 'hello' } })

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Clear' }) !== null).toBe(clears)
    })
  })

  it('places the speaker button in the session header', async () => {
    installSpeechSynthesis()
    const assistantReply: SessionMessageAssistant = {
      id: 'msg_reply',
      type: 'assistant',
      agent: 'build',
      model: { providerID: 'anthropic', id: 'claude-sonnet-4-5' },
      content: [{ type: 'text', text: 'A reply' }],
      time: { created: 1, completed: 2 },
    }
    const preferences = makeUserPreferences({ tts: { ...DEFAULT_TTS_CONFIG, enabled: true, provider: 'builtin' } })

    renderSessionPage({
      messages: [assistantReply],
      extraRoutes: [
        { method: 'GET', path: '/api/settings', respond: () => ({ json: makeSettingsResponse({ preferences }) }) },
      ],
    })
    await waitForComposer()

    const speaker = await screen.findByRole('button', { name: 'Read aloud' })

    expect(screen.getByTestId('session-header-region')).toContainElement(speaker)
    expect(screen.queryByTestId('composer-trailing-slot')).not.toBeInTheDocument()
  })

  it('places the speaker button in the mobile session header', async () => {
    installWindowSize(480)
    installSpeechSynthesis()
    const assistantReply: SessionMessageAssistant = {
      id: 'msg_reply',
      type: 'assistant',
      agent: 'build',
      model: { providerID: 'anthropic', id: 'claude-sonnet-4-5' },
      content: [{ type: 'text', text: 'A reply' }],
      time: { created: 1, completed: 2 },
    }
    const preferences = makeUserPreferences({ tts: { ...DEFAULT_TTS_CONFIG, enabled: true, provider: 'builtin' } })

    renderSessionPage({
      messages: [assistantReply],
      extraRoutes: [
        { method: 'GET', path: '/api/settings', respond: () => ({ json: makeSettingsResponse({ preferences }) }) },
      ],
    })
    await waitForComposer()
    await screen.findByText('A reply')

    const speaker = await screen.findByRole('button', { name: 'Read aloud' })

    expect(screen.getByTestId('session-header-region')).toContainElement(speaker)
    expect(screen.queryByTestId('composer-trailing-slot')).not.toBeInTheDocument()
  })

  it.each(VIEWPORTS)('interrupts the active session from the composer stop button on $name', async ({ width }) => {
    installWindowSize(width)
    const { fetchFake } = renderSessionPage({ activeSessions: ['session-1'] })
    await waitForComposer()
    await screen.findByTitle('Stop')

    fireEvent.click(stopButton())

    await waitFor(() => {
      expect(
        fetchFake.findRequests('POST', /\/api\/opencode\/api\/session\/session-1\/interrupt$/),
      ).toHaveLength(1)
    })
  })

  it.each(VIEWPORTS)('renders a single composer stop button while the session is active on $name', async ({ width }) => {
    installWindowSize(width)
    renderSessionPage({ activeSessions: ['session-1'] })
    await waitForComposer()
    await screen.findByTitle('Stop')

    expect(screen.getAllByTitle('Stop')).toHaveLength(1)
    expect(stopButton()).toBeInTheDocument()
  })

  it.each(VIEWPORTS)('hides the stop button while the session is idle on $name', async ({ width }) => {
    installWindowSize(width)
    renderSessionPage()
    await waitForComposer()

    expect(screen.queryByTitle('Stop')).not.toBeInTheDocument()
  })

  it('keeps the composer usable while the live stream is down', async () => {
    const { eventStream } = renderSessionPage()
    await waitForComposer()

    expect(eventStream?.openedUrls.length).toBeGreaterThan(0)
    expect(promptTextarea()).toBeEnabled()
  })

  it('keeps message list clearance when the prompt overlay remounts after a message edit', async () => {
    renderSessionPage()
    await waitForComposer()

    resizeObserver.reportHeight(PROMPT_OVERLAY_HEIGHT)
    const clearance = `${PROMPT_OVERLAY_HEIGHT + PROMPT_OVERLAY_CLEARANCE_PX}px`
    expect(paddingBottom()).toBe(clearance)

    act(() => {
      useUIState.setState({ isEditingMessage: true })
    })

    await waitFor(() => {
      expect(paddingBottom()).toBe(`${PROMPT_OVERLAY_CLEARANCE_PX}px`)
    })

    act(() => {
      useUIState.setState({ isEditingMessage: false })
    })

    await waitFor(() => expect(screen.getByTestId('prompt-overlay')).toBeInTheDocument())
    resizeObserver.reportHeight(PROMPT_OVERLAY_HEIGHT)

    expect(paddingBottom()).toBe(clearance)
  })

  it('scrolls to the bottom only once the transcript content is ready', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let resolveMessages = (_result: FetchRouteResult) => {}
    const messageRespond = () => new Promise<FetchRouteResult>((resolve) => {
      resolveMessages = resolve
    })

    renderSessionPage({ messageRespond })
    await waitForComposer()

    expect(transcriptScrollTop()).toBe(0)

    resolveMessages({ json: { data: [makeUserMessage({ id: 'msg_1', text: 'Ready now' })], cursor: {} } })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })

    expect(await screen.findByText('Ready now')).toBeInTheDocument()
    expect(transcriptContainer().scrollTop).toBe(TRANSCRIPT_SCROLL_HEIGHT)
  })
})
