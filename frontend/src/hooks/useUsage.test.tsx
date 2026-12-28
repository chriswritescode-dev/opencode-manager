import { useState } from 'react'
import { QueryClient } from '@tanstack/react-query'
import { act, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { UsageRange, UsageReportResponse } from '@opencode-manager/shared/schemas'
import { getUsageReport, type UsageReportFilter } from '@/api/usage'
import { serverScopedKey } from '@/lib/serverScope'
import { createFetchFake, type FetchRoute, type FetchRouteResult } from '@/test/fetchFake'
import { renderHookWithProviders } from '@/test/render'
import { useUsageReport } from './useUsage'

const hookProviders = {
  auth: false,
  theme: false,
  tts: false,
} as const

const usagePath = '/api/usage'
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const emptyFilter: UsageReportFilter = { providers: [], models: [] }

function makeReport(serverId: string, range: UsageRange = '24h'): UsageReportResponse {
  return {
    status: 'available',
    serverId,
    servers: [],
    range,
    timezone: 'UTC',
    bucketUnit: 'hour',
    from: 0,
    to: 0,
    totals: {
      steps: 0,
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      sessions: null,
      subagents: null,
      activeBuckets: 0,
      tokensPerActiveBucket: null,
      unpricedTokenShare: 0,
      cacheSavings: { usd: null, multiplier: null, unpricedShare: 0 },
    },
    buckets: [],
    providers: [],
    other: null,
    filterOptions: [],
  }
}

function usageRoute(respond: FetchRoute['respond']): FetchRoute {
  return { method: 'GET', path: usagePath, respond }
}

function deferred() {
  let resolve: (result: FetchRouteResult) => void = () => undefined
  const promise = new Promise<FetchRouteResult>((resolveResult) => {
    resolve = resolveResult
  })
  return { promise, resolve }
}

describe('getUsageReport', () => {
  it('builds repeated provider and model params with an encoded timezone and serverId', async () => {
    const report = makeReport('srv/one', '7d')
    const fetchFake = createFetchFake([usageRoute(() => ({ json: report }))])
    fetchFake.install()

    const result = await getUsageReport({
      range: '7d',
      timezone: 'America/New_York',
      serverId: 'srv/one',
      filter: {
        providers: ['anthropic', 'openai'],
        models: [
          { providerID: 'anthropic', id: 'claude' },
          { providerID: 'openai', id: 'gpt', variant: 'high' },
        ],
      },
    })

    expect(result).toEqual(report)
    const request = fetchFake.lastRequest('GET', usagePath)
    expect(request?.searchParams.get('range')).toBe('7d')
    expect(request?.searchParams.get('timezone')).toBe('America/New_York')
    expect(request?.searchParams.get('serverId')).toBe('srv/one')
    expect(request?.searchParams.getAll('provider')).toEqual(['anthropic', 'openai'])
    expect(request?.searchParams.getAll('model')).toEqual(['anthropic/claude', 'openai/gpt#high'])
    expect(request?.url).toContain('timezone=America%2FNew_York')
    expect(request?.url).toContain('serverId=srv%2Fone')
  })
})

describe('useUsageReport', () => {
  it('fetches with range, filter and serverId and exposes the report', async () => {
    const filter: UsageReportFilter = {
      providers: ['anthropic'],
      models: [{ providerID: 'anthropic', id: 'claude' }],
    }
    const report = makeReport('local', '24h')
    const { result, fetchFake, queryClient } = renderHookWithProviders(
      () => useUsageReport({ range: '24h', filter, serverId: 'local' }),
      { ...hookProviders, fetchRoutes: [usageRoute(() => ({ json: report }))] },
    )

    await waitFor(() => expect(result.current.report).toEqual(report))

    const request = fetchFake.lastRequest('GET', usagePath)
    expect(request?.searchParams.get('range')).toBe('24h')
    expect(request?.searchParams.get('timezone')).toBe(timezone)
    expect(request?.searchParams.get('serverId')).toBe('local')
    expect(request?.searchParams.getAll('provider')).toEqual(['anthropic'])
    expect(request?.searchParams.getAll('model')).toEqual(['anthropic/claude'])
    expect(queryClient.getQueryData(serverScopedKey(['usage', 'report', '24h', timezone, filter], 'local'))).toEqual(report)
  })

  it('does not fetch while disabled', async () => {
    const { result, fetchFake } = renderHookWithProviders(
      () => useUsageReport({ range: '24h', serverId: 'local', enabled: false }),
      { ...hookProviders, fetchRoutes: [usageRoute(() => ({ json: makeReport('local') }))] },
    )

    await act(async () => {
      await Promise.resolve()
    })

    expect(fetchFake.findRequests('GET', usagePath)).toHaveLength(0)
    expect(result.current.report).toBeUndefined()
    expect(result.current.isLoading).toBe(false)
  })

  it('requests once when a report fails even if the client retries by default', async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: 2, retryDelay: 0, refetchOnWindowFocus: false },
        mutations: { retry: false },
      },
    })
    const { result, fetchFake } = renderHookWithProviders(
      () => useUsageReport({ range: '24h', serverId: 'local' }),
      {
        ...hookProviders,
        queryClient,
        fetchRoutes: [
          usageRoute(() => ({ status: 500, json: { error: 'Failed to load usage report' } })),
        ],
      },
    )

    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error).toMatchObject({ message: 'Failed to load usage report' })
    expect(fetchFake.findRequests('GET', usagePath)).toHaveLength(1)
  })

  it('refetch requests the report again', async () => {
    const report = makeReport('local')
    const { result, fetchFake } = renderHookWithProviders(
      () => useUsageReport({ range: '24h', serverId: 'local' }),
      { ...hookProviders, fetchRoutes: [usageRoute(() => ({ json: report }))] },
    )

    await waitFor(() => expect(result.current.report).toEqual(report))

    await act(async () => {
      await result.current.refetch()
    })

    expect(fetchFake.findRequests('GET', usagePath)).toHaveLength(2)
  })

  it('keeps the previous report as placeholder while changing range on the same server', async () => {
    const first = makeReport('local', '24h')
    const next = makeReport('local', '7d')
    const pending = deferred()
    let calls = 0
    const { result, fetchFake } = renderHookWithProviders(
      () => {
        const [range, setRange] = useState<UsageRange>('24h')
        return { setRange, usage: useUsageReport({ range, serverId: 'local' }) }
      },
      {
        ...hookProviders,
        fetchRoutes: [
          usageRoute(() => {
            calls += 1
            return calls === 1 ? { json: first } : pending.promise
          }),
        ],
      },
    )

    await waitFor(() => expect(result.current.usage.report).toEqual(first))

    act(() => {
      result.current.setRange('7d')
    })

    expect(result.current.usage.report).toEqual(first)
    expect(result.current.usage.isPlaceholderData).toBe(true)
    await waitFor(() => expect(fetchFake.findRequests('GET', usagePath)).toHaveLength(2))
    expect(fetchFake.lastRequest('GET', usagePath)?.searchParams.get('range')).toBe('7d')

    await act(async () => {
      pending.resolve({ json: next })
    })

    await waitFor(() => expect(result.current.usage.report).toEqual(next))
    expect(result.current.usage.isPlaceholderData).toBe(false)
  })

  it('keeps the previous report as placeholder while changing filter on the same server', async () => {
    const first = makeReport('local', '24h')
    const next = makeReport('local', '24h')
    const pending = deferred()
    const nextFilter: UsageReportFilter = {
      providers: ['anthropic'],
      models: [{ providerID: 'anthropic', id: 'claude' }],
    }
    let calls = 0
    const { result, fetchFake } = renderHookWithProviders(
      () => {
        const [filter, setFilter] = useState<UsageReportFilter>(emptyFilter)
        return { setFilter, usage: useUsageReport({ range: '24h', filter, serverId: 'local' }) }
      },
      {
        ...hookProviders,
        fetchRoutes: [
          usageRoute(() => {
            calls += 1
            return calls === 1 ? { json: first } : pending.promise
          }),
        ],
      },
    )

    await waitFor(() => expect(result.current.usage.report).toEqual(first))

    act(() => {
      result.current.setFilter(nextFilter)
    })

    expect(result.current.usage.report).toEqual(first)
    expect(result.current.usage.isPlaceholderData).toBe(true)
    await waitFor(() => expect(fetchFake.findRequests('GET', usagePath)).toHaveLength(2))
    const request = fetchFake.lastRequest('GET', usagePath)
    expect(request?.searchParams.getAll('provider')).toEqual(['anthropic'])
    expect(request?.searchParams.getAll('model')).toEqual(['anthropic/claude'])

    await act(async () => {
      pending.resolve({ json: next })
    })

    await waitFor(() => expect(result.current.usage.isPlaceholderData).toBe(false))
  })

  it('does not show the previous server report while switching servers', async () => {
    const localReport = makeReport('local', '24h')
    const remoteReport = makeReport('srv_remote', '24h')
    const pending = deferred()
    const { result, fetchFake, queryClient } = renderHookWithProviders(
      () => {
        const [serverId, setServerId] = useState('local')
        return { setServerId, usage: useUsageReport({ range: '24h', serverId }) }
      },
      {
        ...hookProviders,
        fetchRoutes: [
          usageRoute((request) =>
            request.searchParams.get('serverId') === 'local'
              ? { json: localReport }
              : pending.promise,
          ),
        ],
      },
    )

    await waitFor(() => expect(result.current.usage.report).toEqual(localReport))

    act(() => {
      result.current.setServerId('srv_remote')
    })

    expect(result.current.usage.report).toBeUndefined()
    expect(result.current.usage.isLoading).toBe(true)
    await waitFor(() => expect(fetchFake.findRequests('GET', usagePath)).toHaveLength(2))
    expect(fetchFake.lastRequest('GET', usagePath)?.searchParams.get('serverId')).toBe('srv_remote')
    expect(result.current.usage.report).toBeUndefined()

    await act(async () => {
      pending.resolve({ json: remoteReport })
    })

    await waitFor(() => expect(result.current.usage.report).toEqual(remoteReport))
    expect(queryClient.getQueryData(serverScopedKey(['usage', 'report', '24h', timezone, emptyFilter], 'local'))).toEqual(localReport)
    expect(queryClient.getQueryData(serverScopedKey(['usage', 'report', '24h', timezone, emptyFilter], 'srv_remote'))).toEqual(remoteReport)
    expect(queryClient.getQueryData(serverScopedKey(['usage', 'report', '24h', timezone, emptyFilter], 'srv_remote'))).not.toEqual(localReport)
  })
})
