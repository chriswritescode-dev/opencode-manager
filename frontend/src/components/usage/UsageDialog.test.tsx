import type { ReactNode } from 'react'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { parseJsonText } from '@opencode-manager/shared/utils'
import {
  LOCAL_OPENCODE_SERVER_ID,
  USAGE_ALL_SERVERS_ID,
  type OpenCodeServer,
  type UsageReportResponse,
  type UsageServerResult,
} from '@opencode-manager/shared/schemas'
import { readStoredValue } from '@/lib/persistentStorage'
import { useUsageDialog } from '@/hooks/useUsageDialog'
import {
  USAGE_METRIC_STORAGE_KEY,
  USAGE_RANGE_STORAGE_KEY,
} from '@/hooks/useUsagePreferences'
import { SIDEBAR_SERVER_STORAGE_KEY, useSidebarServerStore } from '@/stores/sidebarServerStore'
import { installWindowSize } from '@/test/browserFakes'
import type { FetchRoute, FetchRouteResult } from '@/test/fetchFake'
import { appRoutes } from '@/test/fixtures/appRoutes'
import { makeOpenCodeServer } from '@/test/fixtures/api'
import {
  makeUsageBucket,
  makeUsageModel,
  makeUsageProvider,
  makeUsageReport,
  makeUsageServerResult,
  makeUsageTokens,
  makeUsageTotals,
} from '@/test/fixtures/usage'
import { renderWithProviders } from '@/test/render'
import { LocationCatcher } from '@/test/test-components'
import { UsageDialog } from './UsageDialog'

const USAGE_PATH = '/api/usage'

function storedValue(key: string): string | null {
  const raw = readStoredValue(key)
  if (raw === null) return null
  const parsedValue = z.string().safeParse(parseJsonText(raw))
  return parsedValue.success ? parsedValue.data : null
}

function deferred() {
  let resolve: (result: FetchRouteResult) => void = () => undefined
  const promise = new Promise<FetchRouteResult>((resolveResult) => {
    resolve = resolveResult
  })
  return { promise, resolve }
}

function emptyUsageTotals() {
  return makeUsageTotals({
    steps: 0,
    cost: 0,
    tokens: makeUsageTokens({
      input: 0,
      output: 0,
      reasoning: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 0,
    }),
    sessions: 0,
    activeBuckets: 0,
    tokensPerActiveBucket: null,
    unpricedTokenShare: 0,
    cacheSavings: { usd: null, multiplier: null, unpricedShare: 0 },
  })
}

function partialServers(): UsageServerResult[] {
  return [
    makeUsageServerResult(),
    makeUsageServerResult({
      serverId: 'srv_kitchen',
      name: 'Kitchen',
      status: 'unavailable',
      reason: 'unreachable',
      message: 'Connection refused',
    }),
    makeUsageServerResult({ serverId: 'srv_office', name: 'Office' }),
  ]
}

function OpenUsageButton() {
  const { open } = useUsageDialog()
  return (
    <button type="button" onClick={open}>
      Open usage test
    </button>
  )
}

interface RenderUsageOptions {
  route?: string
  servers?: readonly OpenCodeServer[]
  usageRespond?: FetchRoute['respond']
  wrapper?: ReactNode
  width?: number
}

function renderUsage({
  route = '/?usage=open',
  servers = [],
  usageRespond = () => ({ json: makeUsageReport() }),
  wrapper,
  width = 1024,
}: RenderUsageOptions = {}) {
  installWindowSize(width)
  useSidebarServerStore.setState({ serverId: LOCAL_OPENCODE_SERVER_ID })
  const capturedSearch = { current: '' }
  const result = renderWithProviders(
    <>
      <UsageDialog />
      {wrapper}
      <LocationCatcher capturedSearch={capturedSearch} />
    </>,
    {
      route,
      auth: false,
      theme: false,
      toaster: false,
      fetchRoutes: [
        { method: 'GET', path: USAGE_PATH, respond: usageRespond },
        ...appRoutes({ servers: [...servers], statuses: [] }),
      ],
    },
  )
  return { ...result, capturedSearch }
}

describe('UsageDialog', () => {
  it('opens from the URL, fetches defaults, switches metric and range, persists preferences, and expands rows', async () => {
    const user = userEvent.setup()
    const { fetchFake, unmount } = renderUsage()

    const dialog = await screen.findByRole('dialog', { name: 'Usage' })
    expect(within(dialog).getByText('Usage')).toBeInTheDocument()

    await waitFor(() => expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(1))
    const firstRequest = fetchFake.lastRequest('GET', USAGE_PATH)
    expect(firstRequest?.searchParams.get('range')).toBe('24h')
    expect(firstRequest?.searchParams.get('timezone')).toBe(
      Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    )
    expect(firstRequest?.searchParams.get('serverId')).toBe(LOCAL_OPENCODE_SERVER_ID)
    expect(firstRequest?.searchParams.getAll('provider')).toEqual([])
    expect(firstRequest?.searchParams.getAll('model')).toEqual([])

    expect(screen.getByRole('radio', { name: 'Tokens' })).toBeChecked()
    expect(screen.getByRole('radio', { name: '24h' })).toBeChecked()

    expect(await screen.findByText('4k', { selector: 'p' })).toBeInTheDocument()
    expect(screen.getByText('5 sessions')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Totals' })).toBeInTheDocument()
    expect(screen.getByText('OpenAI')).toBeInTheDocument()

    const anthropicRow = screen.getByText('Anthropic').closest('button')
    if (!(anthropicRow instanceof HTMLButtonElement)) throw new Error('Missing Anthropic row')
    expect(anthropicRow).toHaveAttribute('aria-expanded', 'false')
    await user.click(anthropicRow)
    expect(anthropicRow).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Claude Sonnet')).toBeInTheDocument()
    expect(screen.getByText('Claude Opus')).toBeInTheDocument()
    await user.click(anthropicRow)
    expect(anthropicRow).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Claude Sonnet')).not.toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('size-11')
    expect(screen.getByRole('button', { name: 'Filter usage' })).toHaveClass('size-11')

    const requestsBeforeMetric = fetchFake.findRequests('GET', USAGE_PATH).length
    await user.click(screen.getByRole('radio', { name: 'Cost' }))
    expect(await screen.findByText('$3.50')).toBeInTheDocument()
    expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(requestsBeforeMetric)
    expect(storedValue(USAGE_METRIC_STORAGE_KEY)).toBe('cost')

    await user.click(screen.getByRole('radio', { name: '7d' }))
    await waitFor(() => expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(requestsBeforeMetric + 1))
    expect(fetchFake.lastRequest('GET', USAGE_PATH)?.searchParams.get('range')).toBe('7d')
    expect(storedValue(USAGE_RANGE_STORAGE_KEY)).toBe('7d')

    unmount()

    const second = renderUsage()
    expect(await screen.findByRole('radio', { name: 'Cost' })).toBeChecked()
    expect(screen.getByRole('radio', { name: '7d' })).toBeChecked()
    expect(await screen.findByText('$3.50')).toBeInTheDocument()
    await waitFor(() => expect(second.fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(1))
    expect(second.fetchFake.lastRequest('GET', USAGE_PATH)?.searchParams.get('range')).toBe('7d')
  })

  it('shows hourly and daily bucket labels on both metrics', async () => {
    const user = userEvent.setup()
    const dailyReport = makeUsageReport({
      range: '7d',
      bucketUnit: 'day',
      timezone: 'UTC',
      buckets: [
        makeUsageBucket({ start: Date.UTC(2026, 11, 21, 0, 0, 0), end: Date.UTC(2026, 11, 22, 0, 0, 0) }),
        makeUsageBucket({ start: Date.UTC(2026, 11, 22, 0, 0, 0), end: Date.UTC(2026, 11, 23, 0, 0, 0) }),
        makeUsageBucket({ start: Date.UTC(2026, 11, 23, 0, 0, 0), end: Date.UTC(2026, 11, 24, 0, 0, 0) }),
      ],
    })
    renderUsage({
      usageRespond: (request) =>
        request.searchParams.get('range') === '7d' ? { json: dailyReport } : { json: makeUsageReport() },
    })

    expect(await screen.findByText('12 PM')).toBeInTheDocument()
    expect(screen.getByText('2 PM')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'Cost' }))
    expect(await screen.findByText('$3.50')).toBeInTheDocument()
    expect(screen.getByText('12 PM')).toBeInTheDocument()
    expect(screen.getByText('2 PM')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: '7d' }))
    expect(await screen.findByText('Dec 21')).toBeInTheDocument()
    expect(screen.getByText('Dec 23')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'Tokens' }))
    expect(await screen.findByText('4k', { selector: 'p' })).toBeInTheDocument()
    expect(screen.getByText('Dec 21')).toBeInTheDocument()
    expect(screen.getByText('Dec 23')).toBeInTheDocument()
  })

  it('applies provider and model filters from the filter menu and resets them', async () => {
    const user = userEvent.setup()
    const { fetchFake } = renderUsage()
    expect(await screen.findByText('4k', { selector: 'p' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Filter usage' }))
    await user.click(await screen.findByRole('checkbox', { name: 'Anthropic' }))
    await waitFor(() =>
      expect(fetchFake.lastRequest('GET', USAGE_PATH)?.searchParams.getAll('provider')).toEqual(['anthropic']),
    )
    expect(fetchFake.lastRequest('GET', USAGE_PATH)?.searchParams.getAll('model')).toEqual([])
    expect(await screen.findByText('42 steps · filtered')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('Providers and models')).not.toBeInTheDocument())
    const activeTrigger = screen.getByRole('button', { name: 'Filter usage, active' })
    expect(activeTrigger.querySelector('.bg-highlight')).not.toBeNull()

    await user.click(activeTrigger)
    await screen.findByText('Providers and models')
    expect(screen.getByRole('checkbox', { name: 'Anthropic' })).toBeChecked()
    await user.click(screen.getByRole('checkbox', { name: 'Claude Opus' }))
    await waitFor(() => {
      const request = fetchFake.lastRequest('GET', USAGE_PATH)
      expect(request?.searchParams.getAll('provider')).toEqual([])
      expect(request?.searchParams.getAll('model')).toEqual(['anthropic/claude-sonnet'])
    })

    await user.click(screen.getByRole('button', { name: 'Reset' }))
    expect(await screen.findByText('5 sessions')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('Providers and models')).not.toBeInTheDocument())
    const resetTrigger = screen.getByRole('button', { name: 'Filter usage' })
    expect(resetTrigger.querySelector('.bg-highlight')).toBeNull()

    await user.click(screen.getByRole('radio', { name: '7d' }))
    await waitFor(() => {
      const request = fetchFake.lastRequest('GET', USAGE_PATH)
      expect(request?.searchParams.get('range')).toBe('7d')
      expect(request?.searchParams.getAll('provider')).toEqual([])
      expect(request?.searchParams.getAll('model')).toEqual([])
      expect(request?.searchParams.get('serverId')).toBe(LOCAL_OPENCODE_SERVER_ID)
    })

    await user.click(resetTrigger)
    await screen.findByText('Providers and models')
    await user.click(screen.getByRole('checkbox', { name: 'Claude Sonnet' }))
    await waitFor(() => {
      const request = fetchFake.lastRequest('GET', USAGE_PATH)
      expect(request?.searchParams.getAll('provider')).toEqual([])
      expect(request?.searchParams.getAll('model')).toEqual(['anthropic/claude-sonnet'])
    })

    await user.click(screen.getByRole('button', { name: 'Reset' }))
    expect(await screen.findByText('5 sessions')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('Providers and models')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Filter usage' })).toBeInTheDocument()
  })

  it('switches to an enabled linked server, clears the filter, and hides previous server data while loading', async () => {
    const user = userEvent.setup()
    const pendingKitchen = deferred()
    const kitchen = makeOpenCodeServer({ id: 'srv_kitchen', name: 'Kitchen' })
    const { fetchFake } = renderUsage({
      servers: [kitchen],
      usageRespond: (request) => {
        if (request.searchParams.get('serverId') === 'srv_kitchen') return pendingKitchen.promise
        return { json: makeUsageReport() }
      },
    })

    const dialog = await screen.findByRole('dialog', { name: 'Usage' })
    expect(await screen.findByText('4k', { selector: 'p' })).toBeInTheDocument()
    expect(await within(dialog).findByText('OC Manager')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Filter usage' }))
    await user.click(await screen.findByRole('checkbox', { name: 'Anthropic' }))
    await waitFor(() =>
      expect(fetchFake.lastRequest('GET', USAGE_PATH)?.searchParams.getAll('provider')).toEqual(['anthropic']),
    )

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('Providers and models')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Filter usage, active' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Filter usage, active' }))
    await screen.findByText('Server')
    await user.click(screen.getByRole('button', { name: 'Kitchen' }))

    await waitFor(() => {
      const request = fetchFake.lastRequest('GET', USAGE_PATH)
      expect(request?.searchParams.get('serverId')).toBe('srv_kitchen')
      expect(request?.searchParams.getAll('provider')).toEqual([])
      expect(request?.searchParams.getAll('model')).toEqual([])
    })
    expect(useSidebarServerStore.getState().serverId).toBe('srv_kitchen')
    expect(storedValue(SIDEBAR_SERVER_STORAGE_KEY)).toBe('srv_kitchen')

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('Server')).not.toBeInTheDocument())

    expect(screen.queryByText('4k')).not.toBeInTheDocument()
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Filter usage' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Filter usage, active' })).not.toBeInTheDocument()

    await act(async () => {
      pendingKitchen.resolve({
        json: makeUsageReport({
          serverId: 'srv_kitchen',
          totals: makeUsageTotals({
            sessions: 2,
            tokens: makeUsageTokens({ total: 45000 }),
          }),
        }),
      })
    })

    expect(await screen.findByText('45k', { selector: 'p' })).toBeInTheDocument()
    expect(screen.getByText('2 sessions')).toBeInTheDocument()
    expect(document.querySelector('[aria-busy="true"]')).toBeNull()
  })

  it('requests a single aggregate report for all servers without changing the sidebar selection', async () => {
    const user = userEvent.setup()
    const kitchen = makeOpenCodeServer({ id: 'srv_kitchen', name: 'Kitchen' })
    const allReport = makeUsageReport({
      serverId: USAGE_ALL_SERVERS_ID,
      servers: [
        makeUsageServerResult(),
        makeUsageServerResult({ serverId: 'srv_kitchen', name: 'Kitchen' }),
        makeUsageServerResult({ serverId: 'srv_office', name: 'Office' }),
      ],
      totals: makeUsageTotals({ sessions: 139 }),
    })
    const { fetchFake } = renderUsage({
      servers: [kitchen],
      usageRespond: (request) =>
        request.searchParams.get('serverId') === USAGE_ALL_SERVERS_ID
          ? { json: allReport }
          : { json: makeUsageReport() },
    })

    const dialog = await screen.findByRole('dialog', { name: 'Usage' })
    expect(await screen.findByText('4k', { selector: 'p' })).toBeInTheDocument()
    expect(await within(dialog).findByText('OC Manager')).toBeInTheDocument()

    const before = readStoredValue(SIDEBAR_SERVER_STORAGE_KEY)
    await user.click(screen.getByRole('button', { name: 'Filter usage' }))
    await screen.findByText('Server')
    await user.click(screen.getByRole('button', { name: 'All servers' }))

    await waitFor(() => expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(2))
    const requests = fetchFake.findRequests('GET', USAGE_PATH)
    expect(requests[1].searchParams.get('serverId')).toBe(USAGE_ALL_SERVERS_ID)
    expect(
      requests.filter((request) => request.searchParams.get('serverId') === USAGE_ALL_SERVERS_ID),
    ).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'All servers' })).toHaveAttribute('aria-pressed', 'true')

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('Server')).not.toBeInTheDocument())

    expect(within(dialog).getByText('All servers')).toBeInTheDocument()
    expect(await screen.findByText('139 sessions · 3 servers')).toBeInTheDocument()
    expect(useSidebarServerStore.getState().serverId).toBe(LOCAL_OPENCODE_SERVER_ID)
    expect(readStoredValue(SIDEBAR_SERVER_STORAGE_KEY)).toBe(before)
  })

  it('resets all-servers mode when the dialog is closed and reopened', async () => {
    const user = userEvent.setup()
    const kitchen = makeOpenCodeServer({ id: 'srv_kitchen', name: 'Kitchen' })
    const allReport = makeUsageReport({
      serverId: USAGE_ALL_SERVERS_ID,
      servers: [
        makeUsageServerResult(),
        makeUsageServerResult({ serverId: 'srv_kitchen', name: 'Kitchen' }),
      ],
      totals: makeUsageTotals({ sessions: 139 }),
    })
    const localReport = makeUsageReport({ totals: makeUsageTotals({ sessions: 5 }) })
    const { fetchFake, queryClient, capturedSearch } = renderUsage({
      servers: [kitchen],
      usageRespond: (request) =>
        request.searchParams.get('serverId') === USAGE_ALL_SERVERS_ID
          ? { json: allReport }
          : { json: localReport },
      wrapper: <OpenUsageButton />,
    })

    const dialog = await screen.findByRole('dialog', { name: 'Usage' })
    expect(await screen.findByText('4k', { selector: 'p' })).toBeInTheDocument()
    expect(await within(dialog).findByText('OC Manager')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Filter usage' }))
    await screen.findByText('Server')
    await user.click(screen.getByRole('button', { name: 'All servers' }))
    expect(await screen.findByText('139 sessions · 2 servers')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('Server')).not.toBeInTheDocument())
    expect(within(dialog).getByText('All servers')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(capturedSearch.current).toBe('')

    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ['usage'] })
    })
    const requestsBeforeReopen = fetchFake.findRequests('GET', USAGE_PATH).length
    await user.click(screen.getByRole('button', { name: 'Open usage test' }))

    const reopenedDialog = await screen.findByRole('dialog', { name: 'Usage' })
    await waitFor(() =>
      expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(requestsBeforeReopen + 1),
    )
    expect(fetchFake.lastRequest('GET', USAGE_PATH)?.searchParams.get('serverId')).toBe(
      LOCAL_OPENCODE_SERVER_ID,
    )
    expect(within(reopenedDialog).queryByText('All servers')).not.toBeInTheDocument()
    expect(within(reopenedDialog).getByText('OC Manager')).toBeInTheDocument()
    expect(capturedSearch.current).toBe('?usage=open')
  })

  it('hides the server section when no linked servers are enabled', async () => {
    const user = userEvent.setup()
    renderUsage()
    expect(await screen.findByText('4k', { selector: 'p' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Filter usage' }))
    expect(await screen.findByText('Providers and models')).toBeInTheDocument()
    expect(screen.queryByText('Server')).not.toBeInTheDocument()
    expect(screen.queryByText('All servers')).not.toBeInTheDocument()
    expect(screen.queryByText('OC Manager')).not.toBeInTheDocument()
  })

  it('shows a partial notice for unavailable servers and retries from it', async () => {
    const user = userEvent.setup()
    const report = makeUsageReport({
      serverId: USAGE_ALL_SERVERS_ID,
      servers: partialServers(),
      totals: makeUsageTotals({ sessions: 118 }),
    })
    const { fetchFake } = renderUsage({ usageRespond: () => ({ json: report }) })

    expect(await screen.findByText('118 sessions · 2 of 3 servers')).toBeInTheDocument()
    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('Totals are partial.')
    expect(status).toHaveTextContent('Connection refused')
    expect(status).not.toHaveTextContent('Kitchen: Connection refused')

    await user.click(within(status).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(2))
  })

  it('shows the partial notice above the empty range state', async () => {
    const report = makeUsageReport({
      serverId: USAGE_ALL_SERVERS_ID,
      servers: partialServers(),
      totals: emptyUsageTotals(),
      buckets: [],
      providers: [],
      other: null,
    })
    renderUsage({ usageRespond: () => ({ json: report }) })

    const title = await screen.findByText('No usage in the last 24 hours')
    expect(screen.getByText('Choose a longer range or start a session.')).toBeInTheDocument()
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Totals are partial.')
    expect(status).toHaveTextContent('Connection refused')
    expect(status).not.toHaveTextContent('Kitchen: Connection refused')
    expect(status.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows the filtered empty state with a reset action while keeping the partial notice', async () => {
    const user = userEvent.setup()
    const emptyReport = makeUsageReport({
      servers: partialServers(),
      totals: emptyUsageTotals(),
      buckets: [],
      providers: makeUsageReport().providers,
      other: null,
    })
    const fullReport = makeUsageReport({ servers: partialServers() })
    const { fetchFake } = renderUsage({
      usageRespond: (request) =>
        request.searchParams.getAll('provider').length > 0
          ? { json: emptyReport }
          : { json: fullReport },
    })
    expect(await screen.findByText('4k', { selector: 'p' })).toBeInTheDocument()
    expect(fetchFake.lastRequest('GET', USAGE_PATH)?.searchParams.getAll('provider')).toEqual([])
    expect(fetchFake.lastRequest('GET', USAGE_PATH)?.searchParams.getAll('model')).toEqual([])

    await user.click(screen.getByRole('button', { name: 'Filter usage' }))
    await user.click(await screen.findByRole('checkbox', { name: 'Anthropic' }))
    await waitFor(() =>
      expect(fetchFake.lastRequest('GET', USAGE_PATH)?.searchParams.getAll('provider')).toEqual(['anthropic']),
    )
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('Providers and models')).not.toBeInTheDocument())

    expect(await screen.findByText('No usage matches this filter')).toBeInTheDocument()
    expect(screen.queryByText('No usage in the last 24 hours')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Totals are partial.')

    await user.click(screen.getByRole('button', { name: 'Reset' }))
    expect(await screen.findByText('4k', { selector: 'p' })).toBeInTheDocument()
    expect(screen.queryByText('No usage matches this filter')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Filter usage' })).toBeInTheDocument()
  })

  it('shows a skeleton while loading and keeps the controls usable', async () => {
    const user = userEvent.setup()
    const pending = deferred()
    const { fetchFake } = renderUsage({ usageRespond: () => pending.promise })

    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).not.toBeNull())
    const skeleton = document.querySelector('[aria-busy="true"]')
    expect(skeleton?.children).toHaveLength(2)
    expect(screen.getByRole('radiogroup', { name: 'Metric' })).toBeInTheDocument()
    expect(screen.getByRole('radiogroup', { name: 'Range' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Tokens' })).toBeChecked()
    expect(screen.getByRole('radio', { name: '24h' })).toBeChecked()

    await user.click(screen.getByRole('radio', { name: '7d' }))
    await waitFor(() => expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(2))
    expect(fetchFake.lastRequest('GET', USAGE_PATH)?.searchParams.get('range')).toBe('7d')

    await act(async () => {
      pending.resolve({ json: makeUsageReport() })
    })
    expect(await screen.findByText('4k', { selector: 'p' })).toBeInTheDocument()
    expect(document.querySelector('[aria-busy="true"]')).toBeNull()
  })

  it('renders the hero headline, chart, and breakdown in one card above a separate Totals card', async () => {
    renderUsage()
    const dialog = await screen.findByRole('dialog', { name: 'Usage' })
    await screen.findByText('4k', { selector: 'p' })

    const hero = dialog.querySelector('section')
    if (!(hero instanceof HTMLElement)) throw new Error('Missing hero card')
    expect(hero).toHaveClass('rounded-xl', 'border', 'border-border', 'bg-card', 'p-4')
    expect(within(hero).getByText('4k', { selector: 'p' })).toBeInTheDocument()
    expect(within(hero).getByRole('slider', { name: 'Usage chart' })).toBeInTheDocument()
    expect(within(hero).getByRole('region', { name: 'Breakdown' })).toBeInTheDocument()

    const totals = screen.getByRole('heading', { name: 'Totals' }).closest('div')
    expect(totals).toHaveClass('rounded-xl', 'border', 'border-border', 'bg-card', 'p-4')
    expect(hero.contains(totals)).toBe(false)
  })

  it('shows processed tokens total and per-active-bucket rate alongside cache savings', async () => {
    renderUsage()
    await screen.findByText('4k', { selector: 'p' })

    expect(screen.getByText('Processed tokens')).toBeInTheDocument()
    expect(screen.getByText('1k per active hour')).toBeInTheDocument()
    expect(screen.getByText('Cache savings')).toBeInTheDocument()
    expect(screen.getByText('$2.10')).toBeInTheDocument()
    expect(screen.getByText('1.8x')).toBeInTheDocument()
  })

  it('resets bar selection when the range changes', async () => {
    const user = userEvent.setup()
    renderUsage({
      usageRespond: (request) =>
        request.searchParams.get('range') === '7d'
          ? { json: makeUsageReport({ range: '7d', totals: makeUsageTotals({ sessions: 8 }) }) }
          : { json: makeUsageReport() },
    })
    await screen.findByText('4k', { selector: 'p' })
    const slider = screen.getByRole('slider', { name: 'Usage chart' })
    fireEvent.keyDown(slider, { key: 'Home' })
    expect(document.querySelector('[data-usage-tooltip]')).not.toBeNull()

    await user.click(screen.getByRole('radio', { name: '7d' }))
    expect(await screen.findByText('8 sessions')).toBeInTheDocument()
    expect(document.querySelector('[data-usage-tooltip]')).toBeNull()
    expect(screen.getByRole('slider', { name: 'Usage chart' })).toHaveAttribute(
      'aria-valuetext',
      '2 PM – 3 PM · 2k tokens · $1.45',
    )
  })

  it('uses singular step labels for one step in rows and the subtitle', async () => {
    const report = makeUsageReport({
      totals: makeUsageTotals({ steps: 1, sessions: null }),
      providers: [
        makeUsageProvider({
          providerId: 'anthropic',
          name: 'Anthropic',
          steps: 1,
          models: [makeUsageModel({ steps: 1 })],
        }),
      ],
    })
    renderUsage({ usageRespond: () => ({ json: report }) })

    await screen.findByText('4k', { selector: 'p' })
    expect(screen.getByText('1 step')).toBeInTheDocument()
    const row = screen.getByText('Anthropic').closest('button')
    if (!(row instanceof HTMLButtonElement)) throw new Error('Missing Anthropic row')
    expect(row).toHaveTextContent('100.0% · 1 step')
    expect(screen.queryByText(/1 steps/)).not.toBeInTheDocument()
  })

  it('shows the request error banner and retries on Try again', async () => {
    const user = userEvent.setup()
    let calls = 0
    const { fetchFake } = renderUsage({
      usageRespond: () => {
        calls += 1
        return calls === 1 ? { status: 500, json: { error: 'Boom' } } : { json: makeUsageReport() }
      },
    })

    expect(await screen.findByText('Usage unavailable')).toBeInTheDocument()
    expect(screen.getByText('Boom')).toBeInTheDocument()
    expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(2))
    expect(await screen.findByText('4k', { selector: 'p' })).toBeInTheDocument()
  })

  it('shows every server message for an unavailable response and retries', async () => {
    const user = userEvent.setup()
    let calls = 0
    const unavailable: UsageReportResponse = {
      status: 'unavailable',
      serverId: USAGE_ALL_SERVERS_ID,
      servers: [
        {
          serverId: 'local',
          name: 'OC Manager',
          status: 'unavailable',
          reason: 'timeout',
          message: 'Timed out',
        },
        {
          serverId: 'srv_kitchen',
          name: 'Kitchen',
          status: 'unavailable',
          reason: 'unreachable',
          message: 'Connection refused',
        },
      ],
    }
    const { fetchFake } = renderUsage({
      usageRespond: () => {
        calls += 1
        return calls === 1 ? { json: unavailable } : { json: makeUsageReport() }
      },
    })

    expect(await screen.findByText('Usage unavailable')).toBeInTheDocument()
    expect(screen.getByText('Timed out Connection refused')).toBeInTheDocument()
    expect(screen.queryByText('OC Manager: Timed out · Kitchen: Connection refused')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(2))
    expect(await screen.findByText('4k', { selector: 'p' })).toBeInTheDocument()
  })

  it('shows unpriced cost placeholders and the full unpriced note', async () => {
    const user = userEvent.setup()
    const unpricedProvider = makeUsageProvider({
      providerId: 'anthropic',
      name: 'Anthropic',
      priced: false,
      cost: 0,
      steps: 12,
      models: [
        makeUsageModel({
          providerId: 'anthropic',
          modelId: 'claude-sonnet',
          name: 'Claude Sonnet',
          priced: false,
          cost: 0,
          steps: 12,
        }),
      ],
    })
    const report = makeUsageReport({
      providers: [unpricedProvider],
      totals: makeUsageTotals({
        steps: 12,
        cost: 0,
        unpricedTokenShare: 1,
        cacheSavings: { usd: null, multiplier: null, unpricedShare: 0 },
      }),
    })
    renderUsage({ usageRespond: () => ({ json: report }) })

    await screen.findByText('4k', { selector: 'p' })
    await user.click(screen.getByRole('radio', { name: 'Cost' }))
    expect(
      await screen.findByText(
        '100% of tokens come from models without a price, so spend and savings are partial.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('—', { selector: 'p' })).toBeInTheDocument()
    expect(screen.getByText('No price · 12 steps')).toBeInTheDocument()
    expect(screen.getByText('No prices for cached models')).toBeInTheDocument()
  })

  it('shows the partial unpriced note, savings multiplier, excluded share, and cache writes', async () => {
    const user = userEvent.setup()
    const report = makeUsageReport({
      totals: makeUsageTotals({
        unpricedTokenShare: 0.98,
        tokens: makeUsageTokens({ cacheWrite: 2000 }),
        cacheSavings: { usd: 1.2, multiplier: 10, unpricedShare: 0.12 },
      }),
    })
    renderUsage({ usageRespond: () => ({ json: report }) })

    await screen.findByText('4k', { selector: 'p' })
    await user.click(screen.getByRole('radio', { name: 'Cost' }))
    expect(await screen.findByText('$3.50', { selector: 'p' })).toBeInTheDocument()
    expect(
      screen.getByText(
        '98% of tokens come from models without a price, so spend and savings are partial.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('$1.20')).toBeInTheDocument()
    expect(screen.getByText('10.0x · Excludes 12% unpriced')).toBeInTheDocument()
    expect(screen.getByText('2k written')).toBeInTheDocument()
  })

  it('keeps the previous report at reduced opacity while a new range is loading', async () => {
    const user = userEvent.setup()
    const pending = deferred()
    const firstReport = makeUsageReport()
    const secondReport = makeUsageReport({
      range: '7d',
      totals: makeUsageTotals({
        sessions: 8,
        tokens: makeUsageTokens({ total: 45000 }),
      }),
    })
    const { fetchFake } = renderUsage({
      usageRespond: (request) =>
        request.searchParams.get('range') === '7d' ? pending.promise : { json: firstReport },
    })

    expect(await screen.findByText('4k', { selector: 'p' })).toBeInTheDocument()
    expect(screen.getByText('5 sessions')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: '7d' }))
    await waitFor(() => expect(fetchFake.findRequests('GET', USAGE_PATH)).toHaveLength(2))
    expect(fetchFake.lastRequest('GET', USAGE_PATH)?.searchParams.get('range')).toBe('7d')

    await waitFor(() => {
      const busyBody = document.querySelector('[aria-busy="true"]')
      if (!(busyBody instanceof HTMLElement)) throw new Error('Missing placeholder body')
      expect(busyBody).toHaveClass('opacity-60')
      expect(busyBody).toHaveTextContent('4k')
    })

    await act(async () => {
      pending.resolve({ json: secondReport })
    })

    expect(await screen.findByText('45k', { selector: 'p' })).toBeInTheDocument()
    expect(screen.getByText('8 sessions')).toBeInTheDocument()
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull())
    await waitFor(() => expect(document.querySelector('.opacity-60')).toBeNull())
  })

  it('keeps 44px header controls on mobile', async () => {
    renderUsage({ width: 500 })
    const dialog = await screen.findByRole('dialog', { name: 'Usage' })
    expect(dialog).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('size-11')
    expect(screen.getByRole('button', { name: 'Filter usage' })).toHaveClass('size-11')
    expect(await screen.findByText('4k', { selector: 'p' })).toBeInTheDocument()
  })
})
