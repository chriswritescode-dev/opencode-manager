import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  LOCAL_OPENCODE_SERVER_ID,
  USAGE_ALL_SERVERS_ID,
  type SessionUsage,
  type SessionUsageBreakdown,
  type SessionUsageResponse,
} from '@opencode-manager/shared/schemas'
import { useSidebarServerStore } from '@/stores/sidebarServerStore'
import type { FetchRoute, FetchRouteResult } from '@/test/fetchFake'
import {
  makeSessionUsage,
  makeSessionUsageBreakdown,
  makeUsageModel,
  makeUsageProvider,
  makeUsageServerResult,
  makeUsageTokens,
} from '@/test/fixtures/usage'
import { renderWithProviders } from '@/test/render'
import { SessionUsageContent } from './SessionUsageContent'
import { SessionUsageSheet } from './SessionUsageSheet'

const USAGE_PATH = '/api/usage/sessions/ses_usage'
const BREAKDOWN_PATH = '/api/usage/sessions/ses_usage/breakdown'

function deferred() {
  let resolve: (result: FetchRouteResult) => void = () => undefined
  const promise = new Promise<FetchRouteResult>((resolveResult) => {
    resolve = resolveResult
  })
  return { promise, resolve }
}

function makeUsage(overrides: Partial<SessionUsage> = {}): SessionUsage {
  return makeSessionUsage({
    sessionId: 'ses_usage',
    serverId: 'local',
    cost: 12.84,
    subagents: 3,
    tokens: makeUsageTokens({ total: 38_200_000 }),
    ...overrides,
  })
}

function makeBreakdown(overrides: Partial<SessionUsageBreakdown> = {}): SessionUsageBreakdown {
  return makeSessionUsageBreakdown({
    sessionId: 'ses_usage',
    serverId: 'local',
    steps: 42,
    cacheSavings: { usd: 2.1, multiplier: 1.8, unpricedShare: 0 },
    unpricedTokenShare: 0,
    tokensPerSecond: 64,
    providers: [
      makeUsageProvider({
        providerId: 'anthropic',
        name: 'Anthropic',
        models: [
          makeUsageModel({
            providerId: 'anthropic',
            modelId: 'claude-sonnet',
            name: 'Claude Sonnet',
          }),
        ],
      }),
    ],
    other: null,
    truncated: false,
    ...overrides,
  })
}

interface RenderContentOptions {
  usageRespond?: FetchRoute['respond']
  breakdownRespond?: FetchRoute['respond']
  serverId?: string
}

function renderContent({
  usageRespond = () => ({ json: makeUsage() }),
  breakdownRespond = () => ({ json: makeBreakdown() }),
  serverId,
}: RenderContentOptions = {}) {
  return renderWithProviders(<SessionUsageContent sessionId="ses_usage" />, {
    auth: false,
    theme: false,
    toaster: false,
    serverId: serverId ?? LOCAL_OPENCODE_SERVER_ID,
    fetchRoutes: [
      { method: 'GET', path: USAGE_PATH, respond: usageRespond },
      { method: 'GET', path: BREAKDOWN_PATH, respond: breakdownRespond },
    ],
  })
}

describe('SessionUsageContent', () => {
  it('loads totals once, shows the skeleton while loading, and renders spend, subtitle, and token cells', async () => {
    const pending = deferred()
    const { container, fetchFake } = renderContent({ usageRespond: () => pending.promise })

    const root = container.firstElementChild
    if (!(root instanceof HTMLElement)) throw new Error('Missing scroll root')
    expect(root).toHaveClass('min-h-0', 'flex-1', 'overflow-y-auto', 'p-3')

    await waitFor(() => expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(1))
    expect(fetchFake.findRequests('GET', BREAKDOWN_PATH)).toHaveLength(0)
    const busy = document.querySelector('[aria-busy="true"]')
    expect(busy).not.toBeNull()
    expect(busy?.querySelector('.animate-pulse')).not.toBeNull()

    await act(async () => {
      pending.resolve({ json: makeUsage() })
    })

    expect(await screen.findByText('$12.84')).toBeInTheDocument()
    expect(screen.getByText('38.2M tokens · includes 3 subagents')).toBeInTheDocument()
    expect(screen.getByText('Processed tokens')).toBeInTheDocument()
    expect(screen.getByText('Cached input')).toBeInTheDocument()
    expect(screen.getByText('Uncached input')).toBeInTheDocument()
    expect(screen.getByText('Output')).toBeInTheDocument()
    expect(screen.getByText('Reasoning')).toBeInTheDocument()
    expect(screen.queryByText(/per active/)).not.toBeInTheDocument()
    expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(1)
    expect(fetchFake.findRequests('GET', BREAKDOWN_PATH)).toHaveLength(0)
  })

  it('requests the session server from context instead of the sidebar all-servers selection', async () => {
    useSidebarServerStore.setState({ serverId: USAGE_ALL_SERVERS_ID })
    const { fetchFake } = renderContent({ serverId: 'srv_kitchen' })

    expect(await screen.findByText('$12.84')).toBeInTheDocument()
    const requests = fetchFake.findRequests('GET', USAGE_PATH)
    expect(requests).toHaveLength(1)
    expect(requests[0]?.searchParams.get('serverId')).toBe('srv_kitchen')
  })

  it('loads breakdown on Details open, shows loading and cached data, hides provider names, and reuses cache on reopen', async () => {
    const user = userEvent.setup()
    const pending = deferred()
    const { fetchFake } = renderContent({ breakdownRespond: () => pending.promise })

    expect(await screen.findByText('$12.84')).toBeInTheDocument()
    const details = screen.getByRole('button', { name: 'Details' })
    expect(details).toHaveAttribute('aria-expanded', 'false')
    expect(fetchFake.findRequests('GET', BREAKDOWN_PATH)).toHaveLength(0)

    await user.click(details)
    expect(details).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(fetchFake.findRequests('GET', BREAKDOWN_PATH)).toHaveLength(1))
    expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(1)
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull()

    await act(async () => {
      pending.resolve({ json: makeBreakdown() })
    })

    expect(await screen.findByText('Cache savings')).toBeInTheDocument()
    expect(screen.getByText('$2.10')).toBeInTheDocument()
    expect(screen.getByText('1.8x')).toBeInTheDocument()
    expect(screen.getByText('Speed')).toBeInTheDocument()
    expect(screen.getByText('64 tokens/s')).toBeInTheDocument()
    expect(screen.getByText('Steps')).toBeInTheDocument()
    expect(screen.getByText('42')).toBeInTheDocument()
    expect(screen.getByText('Models')).toBeInTheDocument()
    expect(screen.getByText('Claude Sonnet')).toBeInTheDocument()
    expect(screen.queryByText('Anthropic')).not.toBeInTheDocument()
    expect(document.querySelector('[aria-busy="true"]')).toBeNull()

    await user.click(details)
    expect(screen.queryByText('Claude Sonnet')).not.toBeInTheDocument()
    await user.click(details)
    expect(await screen.findByText('Claude Sonnet')).toBeInTheDocument()
    expect(fetchFake.findRequests('GET', BREAKDOWN_PATH)).toHaveLength(1)
    expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(1)
  })

  it('shows the details error while keeping totals visible and retries breakdown', async () => {
    const user = userEvent.setup()
    let calls = 0
    const { fetchFake } = renderContent({
      breakdownRespond: () => {
        calls += 1
        if (calls === 1) throw new Error('offline')
        return { json: makeBreakdown() }
      },
    })

    expect(await screen.findByText('$12.84')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Details' }))

    expect(await screen.findByText('Details could not be loaded.')).toBeInTheDocument()
    expect(screen.getAllByText('Details could not be loaded.')).toHaveLength(1)
    expect(screen.queryByText('Usage unavailable')).not.toBeInTheDocument()
    expect(screen.getByText('$12.84')).toBeInTheDocument()
    expect(fetchFake.findRequests('GET', BREAKDOWN_PATH)).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('64 tokens/s')).toBeInTheDocument()
    expect(fetchFake.findRequests('GET', BREAKDOWN_PATH)).toHaveLength(2)
    expect(screen.getByText('$12.84')).toBeInTheDocument()
  })

  it('shows unavailable servers for breakdown while keeping totals visible and retries', async () => {
    const user = userEvent.setup()
    let calls = 0
    const unavailable: SessionUsageResponse = {
      status: 'unavailable',
      serverId: 'local',
      servers: [
        makeUsageServerResult({
          status: 'unavailable',
          reason: 'timeout',
          message: 'Timed out',
        }),
      ],
    }
    const { fetchFake } = renderContent({
      breakdownRespond: () => {
        calls += 1
        return calls === 1 ? { json: unavailable } : { json: makeBreakdown() }
      },
    })

    expect(await screen.findByText('$12.84')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Details' }))

    expect(await screen.findByText('Timed out')).toBeInTheDocument()
    expect(screen.queryByText('OC Manager: Timed out')).not.toBeInTheDocument()
    expect(screen.getByText('$12.84')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('64 tokens/s')).toBeInTheDocument()
    expect(fetchFake.findRequests('GET', BREAKDOWN_PATH)).toHaveLength(2)
  })

  it('shows the truncation notice for a truncated breakdown', async () => {
    const user = userEvent.setup()
    renderContent({ breakdownRespond: () => ({ json: makeBreakdown({ truncated: true }) }) })

    expect(await screen.findByText('$12.84')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Details' }))

    expect(
      await screen.findByText('Models, savings and speed cover at most 5,000 steps.'),
    ).toBeInTheDocument()
  })

  it('shows unpriced spend placeholder, note, model row, and cache savings subtitle', async () => {
    const user = userEvent.setup()
    const breakdown = makeBreakdown({
      steps: 12,
      unpricedTokenShare: 1,
      cacheSavings: { usd: null, multiplier: null, unpricedShare: 0 },
      providers: [
        makeUsageProvider({
          providerId: 'anthropic',
          name: 'Anthropic',
          priced: false,
          cost: 0,
          steps: 12,
          tokens: makeUsageTokens({ total: 3800 }),
          models: [
            makeUsageModel({
              providerId: 'anthropic',
              modelId: 'claude-sonnet',
              name: 'Claude Sonnet',
              priced: false,
              cost: 0,
              steps: 12,
              tokens: makeUsageTokens({ total: 3800 }),
            }),
          ],
        }),
      ],
    })
    const { fetchFake } = renderContent({
      usageRespond: () => ({ json: makeUsage({ cost: 0, subagents: 0, tokens: makeUsageTokens({ total: 3800 }) }) }),
      breakdownRespond: () => ({ json: breakdown }),
    })

    expect(await screen.findByText('$0.00')).toBeInTheDocument()
    expect(fetchFake.findRequests('GET', BREAKDOWN_PATH)).toHaveLength(0)

    await user.click(screen.getByRole('button', { name: 'Details' }))

    expect(
      await screen.findByText(
        '100% of tokens come from models without a price, so spend and savings are partial.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('—', { selector: 'p' })).toBeInTheDocument()
    expect(screen.getByText('No price · 12 steps')).toBeInTheDocument()
    expect(screen.getByText('No prices for cached models')).toBeInTheDocument()
  })

  it('shows the empty state without Details and without fetching breakdown', async () => {
    const { fetchFake } = renderContent({
      usageRespond: () => ({
        json: makeUsage({
          cost: 0,
          subagents: 0,
          tokens: makeUsageTokens({
            input: 0,
            output: 0,
            reasoning: 0,
            cacheRead: 0,
            cacheWrite: 0,
            total: 0,
          }),
        }),
      }),
    })

    expect(await screen.findByText('No usage in this session yet')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Details' })).not.toBeInTheDocument()
    expect(screen.queryByText('Totals')).not.toBeInTheDocument()
    expect(screen.queryByText('$0.00')).not.toBeInTheDocument()
    expect(fetchFake.findRequests('GET', BREAKDOWN_PATH)).toHaveLength(0)
  })

  it('shows totals unavailable response and retries', async () => {
    const user = userEvent.setup()
    let calls = 0
    const unavailable: SessionUsageResponse = {
      status: 'unavailable',
      serverId: 'local',
      servers: [
        makeUsageServerResult({
          status: 'unavailable',
          reason: 'timeout',
          message: 'Timed out',
        }),
      ],
    }
    const { fetchFake } = renderContent({
      usageRespond: () => {
        calls += 1
        return calls === 1 ? { json: unavailable } : { json: makeUsage() }
      },
    })

    expect(await screen.findByText('Usage unavailable')).toBeInTheDocument()
    expect(screen.getByText('Timed out')).toBeInTheDocument()
    expect(screen.queryByText('OC Manager: Timed out')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('$12.84')).toBeInTheDocument()
    expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(2)
  })

  it('shows totals HTTP errors and retries', async () => {
    const user = userEvent.setup()
    let calls = 0
    const { fetchFake } = renderContent({
      usageRespond: () => {
        calls += 1
        return calls === 1
          ? { status: 500, json: { error: 'Boom' } }
          : { json: makeUsage() }
      },
    })

    expect(await screen.findByText('Usage unavailable')).toBeInTheDocument()
    expect(screen.getByText('Boom')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('$12.84')).toBeInTheDocument()
    expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(2)
  })
})

describe('SessionUsageSheet', () => {
  it('renders the session usage header, close button, and content', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    renderWithProviders(
      <SessionUsageSheet open onClose={onClose} sessionId="ses_usage" />,
      {
        auth: false,
        theme: false,
        toaster: false,
        fetchRoutes: [
          { method: 'GET', path: USAGE_PATH, respond: () => ({ json: makeUsage() }) },
          { method: 'GET', path: BREAKDOWN_PATH, respond: () => ({ json: makeBreakdown() }) },
        ],
      },
    )

    const dialog = await screen.findByRole('dialog', { name: 'Session usage' })
    expect(dialog).toHaveClass('h-[90dvh]')
    expect(within(dialog).getByText('Session usage', { selector: 'h2.text-lg' })).toHaveClass(
      'text-lg',
      'font-semibold',
      'text-foreground',
    )
    expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveClass('size-11')
    expect(await within(dialog).findByText('$12.84')).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
