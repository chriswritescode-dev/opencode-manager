import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import type { SessionInboxUser, SessionMessageAssistant } from '@opencode-manager/shared/opencode'
import { ComposerPillRows } from './ComposerPillRows'
import { renderWithProviders } from '@/test/render'
import type { FetchRouteResult } from '@/test/fetchFake'

const SHELLS_PATH = '/api/opencode/api/shell'
const GRACE_PERIOD_MS = 5000

const backgroundSubagentTool = (childSessionID: string, description = 'Explore'): SessionMessageAssistant => ({
  id: 'msg-sub',
  type: 'assistant',
  agent: 'build',
  model: { providerID: 'p', id: 'm' },
  content: [
    {
      type: 'tool',
      id: 'tool-sub',
      name: 'subagent',
      state: {
        status: 'completed',
        input: { description },
        content: [{ type: 'text', text: 'started in the background' }],
        metadata: { status: 'running', sessionID: childSessionID },
      },
      time: { created: 1, completed: 2 },
    },
  ],
  time: { created: 1 },
})

const queuedPrompt = (id: string, text: string): SessionInboxUser => ({
  id,
  sessionID: 'session-1',
  type: 'user',
  payload: { text },
  delivery: 'queue',
  time: { created: 1 },
})

type ComposerPillRowsProps = Parameters<typeof ComposerPillRows>[0]

function renderPillRows(overrides: Partial<ComposerPillRowsProps> = {}) {
  const props: ComposerPillRowsProps = {
    sessionID: 'session-1',
    directory: '/repo',
    messages: [],
    isSessionActive: false,
    pending: [],
    connected: true,
    ...overrides,
  }
  return renderWithProviders(<ComposerPillRows {...props} />, {
    auth: false,
    theme: false,
    toaster: false,
    fetchRoutes: [
      { method: 'GET', path: SHELLS_PATH, respond: () => ({ json: { data: [] } }) },
      { method: 'GET', path: '/api/multi-runs', respond: () => ({ json: { runs: [] } }) },
      {
        method: 'GET',
        path: '/api/opencode/api/session/:sessionID',
        respond: () => new Promise<FetchRouteResult>(() => {}),
      },
    ],
  })
}

describe('ComposerPillRows', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders no pills while nothing is active', async () => {
    const result = renderPillRows()

    await waitFor(() => expect(result.fetchFake.lastRequest('GET', SHELLS_PATH)).toBeDefined())
    expect(screen.getByTestId('composer-pill-rows')).toBeEmptyDOMElement()
  })

  it('shows a queued pill that expands to the queued prompts', async () => {
    renderPillRows({ pending: [queuedPrompt('inbox_1', 'Wait for me')] })

    fireEvent.click(await screen.findByRole('button', { name: /1 queued/ }))

    expect(screen.getByText('Wait for me')).toBeInTheDocument()
  })

  it('shows the reconnecting pill after the grace period', async () => {
    vi.useFakeTimers()
    renderPillRows({ connected: false })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(GRACE_PERIOD_MS)
    })

    expect(screen.getByRole('status')).toHaveTextContent('Not connected — live updates unavailable')
  })

  it('shows the background work pill for a running subagent', async () => {
    renderPillRows({ messages: [backgroundSubagentTool('child-1')] })

    expect(await screen.findByRole('button', { name: /1 running/ })).toBeInTheDocument()
  })

  it('renders the voice slot when one is provided', () => {
    renderPillRows({ ttsSlot: <span>Speaking</span> })

    expect(screen.getByText('Speaking')).toBeInTheDocument()
  })

  it('floats above the composer and opens the running list upward', async () => {
    renderPillRows({ messages: [backgroundSubagentTool('child-1')] })

    expect(screen.getByTestId('composer-pill-rows')).toHaveClass('pointer-events-none', 'items-end', 'w-full', 'min-w-0')

    fireEvent.click(await screen.findByRole('button', { name: /1 running/ }))

    expect(screen.getByRole('button', { name: /1 running/ }).parentElement).toHaveClass('flex-col-reverse')
  })
})
