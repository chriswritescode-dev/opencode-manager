import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClientError, type ModelInfo, type ProviderInfo, type SessionStatsInfo, type SessionStatsModelUsage, type TokenUsageInfo } from '@opencode-manager/shared/opencode'
import {
  LOCAL_OPENCODE_SERVER_ID,
  USAGE_ALL_SERVERS_ID,
  type UsageBucket,
  type UsageProvider,
  type UsageRange,
  type UsageReport,
  type UsageReportResponse,
  type UsageTokens,
} from '@opencode-manager/shared/schemas'
import { createStubOpenCodeClient, modelInfo, type OpenCodeApiOverrides } from '../../helpers/stub-opencode-client'
import { createTestDatabase, seedOpenCodeServer } from '../../helpers/test-database'
import type { OpenCodeClient } from '../../../src/services/opencode/client'
import { OpenCodeServerNotFoundError, OpenCodeServerRegistry } from '../../../src/services/opencode-server-registry'
import { UsageService } from '../../../src/services/usage/service'
import { buildUsageWindows, formatLocalDate, type UsageWindow, type UsageWindows } from '../../../src/services/usage/windows'
import { readManagerLogEntries } from '../../../src/utils/log-buffer'

const UTC = 'UTC'
const NOW = Date.UTC(2026, 5, 15, 12, 34, 56, 789)
const LOCAL_NAME = 'The local OpenCode server'

type ExperimentalOverrides = NonNullable<OpenCodeApiOverrides['experimental']>
type SessionOverrides = NonNullable<ExperimentalOverrides['session']>
type StatsFn = NonNullable<SessionOverrides['stats']>
type ServerOverrides = NonNullable<OpenCodeApiOverrides['server']>
type InfoFn = NonNullable<ServerOverrides['info']>
type ModelOverrides = NonNullable<OpenCodeApiOverrides['model']>
type ModelListFn = NonNullable<ModelOverrides['list']>
type ProviderOverrides = NonNullable<OpenCodeApiOverrides['provider']>
type ProviderListFn = NonNullable<ProviderOverrides['list']>

interface StatsInput {
  readonly from?: number
  readonly to?: number
  readonly timezone?: string
  readonly tools?: 'none' | 'summary' | 'detail'
}

interface StubClientOptions {
  info?: InfoFn
  modelList?: ModelListFn
  providerList?: ProviderListFn
  stats?: StatsFn
  models?: ModelInfo[]
  providers?: ProviderInfo[]
}

interface FixtureServer {
  name: string
  enabled?: boolean
  client: OpenCodeClient
}

interface Fixture {
  registry: StubRegistry
  ids: Map<string, string>
}

interface Deferred<Value> {
  promise: Promise<Value>
  resolve: (value: Value) => void
  reject: (cause: Error) => void
}

interface PendingStatsCall {
  input: StatsInput
  deferred: Deferred<SessionStatsInfo>
}

interface ProviderRow {
  providerId: string
  cost: number
  tokens: number
}

interface FailureCase {
  cause: () => Error
  reason: 'unreachable' | 'timeout' | 'unsupported' | 'error'
  message: string
  logText?: string
}

class StubRegistry extends OpenCodeServerRegistry {
  private readonly stubClients = new Map<string, OpenCodeClient>()

  setClient(serverId: string, client: OpenCodeClient): void {
    this.stubClients.set(serverId, client)
  }

  override getClient(serverId: string): OpenCodeClient {
    if (serverId === LOCAL_OPENCODE_SERVER_ID) {
      return super.getClient(serverId)
    }
    const server = this.get(serverId)
    if (server === null) throw new OpenCodeServerNotFoundError(serverId, 'unknown')
    if (!server.enabled) throw new OpenCodeServerNotFoundError(serverId, 'disabled')
    const client = this.stubClients.get(serverId)
    if (client === undefined) throw new Error(`No stub client for ${serverId}`)
    return client
  }
}

function tokenInfo(figures: { input?: number; output?: number; reasoning?: number; cacheRead?: number; cacheWrite?: number } = {}): TokenUsageInfo {
  return {
    input: figures.input ?? 0,
    output: figures.output ?? 0,
    reasoning: figures.reasoning ?? 0,
    cache: { read: figures.cacheRead ?? 0, write: figures.cacheWrite ?? 0 },
  }
}

function modelUsage(overrides: Partial<SessionStatsModelUsage> = {}): SessionStatsModelUsage {
  return {
    model: { id: 'gpt', providerID: 'openai' },
    steps: 1,
    tokens: tokenInfo(),
    cost: 0,
    ...overrides,
  }
}

function statsInfo(overrides: Partial<SessionStatsInfo> = {}): SessionStatsInfo {
  return {
    range: { from: 0, to: 0 },
    sessions: 0,
    subagents: 0,
    prompts: 0,
    steps: 0,
    tokens: tokenInfo(),
    cost: 0,
    tools: { mode: 'none' },
    activeDays: 0,
    streak: 0,
    activity: [],
    models: [],
    ...overrides,
  }
}

function providerFixture(overrides: Partial<ProviderInfo> = {}): ProviderInfo {
  const provider: ProviderInfo & { variables: Record<string, string> } = {
    id: 'openai',
    name: 'OpenAI',
    activation: 'enabled',
    package: '@ai-sdk/openai',
    ...overrides,
    variables: {},
  }
  return provider
}

function pricedModel(
  providerID: string,
  modelId: string,
  name: string,
  input: number,
  output: number,
  cacheRead: number,
  cacheWrite = 0,
): ModelInfo {
  return modelInfo({
    id: modelId,
    modelID: modelId,
    providerID,
    name,
    cost: [{ input, output, cache: { read: cacheRead, write: cacheWrite } }],
  })
}

function makeClient(options: StubClientOptions = {}): OpenCodeClient {
  const info = options.info ?? vi.fn<InfoFn>(async () => ({ version: '2.0.15', pid: 1, urls: [], paths: { tmp: '/tmp' } }))
  const modelList = options.modelList ?? vi.fn<ModelListFn>(async () => ({ location: { directory: '/tmp/repo' }, data: options.models ?? [] }))
  const providerList = options.providerList ?? vi.fn<ProviderListFn>(async () => ({ location: { directory: '/tmp/repo' }, data: options.providers ?? [] }))
  const stats = options.stats ?? vi.fn<StatsFn>(async () => statsInfo())
  return createStubOpenCodeClient({
    api: {
      server: { info },
      model: { list: modelList },
      provider: { list: providerList },
      experimental: { session: { stats } },
    },
  })
}

function statsMock(handler: (input: StatsInput) => Promise<SessionStatsInfo> | SessionStatsInfo) {
  return vi.fn<StatsFn>(async (input) => handler(input ?? {}))
}

function windowedStatsMock(whole: SessionStatsInfo, windowStats: Map<number, SessionStatsInfo> = new Map()) {
  return statsMock((input) => {
    if (input.timezone !== undefined) return whole
    const start = input.from
    if (start !== undefined) {
      const matched = windowStats.get(start)
      if (matched !== undefined) return matched
    }
    return statsInfo({ range: { from: input.from ?? 0, to: input.to ?? 0 } })
  })
}

function createFixture(localClient: OpenCodeClient, servers: FixtureServer[] = []): Fixture {
  const db = createTestDatabase()
  const registry = new StubRegistry(db, localClient)
  const ids = new Map<string, string>()
  let index = 0
  for (const server of servers) {
    index += 1
    const seeded = seedOpenCodeServer(db, {
      name: server.name,
      baseUrl: `http://127.0.0.1:${6000 + index}`,
      enabled: server.enabled ?? true,
    })
    registry.setClient(seeded.id, server.client)
    ids.set(server.name, seeded.id)
  }
  return { registry, ids }
}

function requireId(ids: Map<string, string>, name: string): string {
  const id = ids.get(name)
  if (id === undefined) throw new Error(`Missing server id for ${name}`)
  return id
}

function available(response: UsageReportResponse): UsageReport {
  if (response.status !== 'available') throw new Error(`Expected available report, got ${response.status}`)
  return response
}

function windowAt(windows: UsageWindows, index: number): UsageWindow {
  const window = windows.windows[index]
  if (window === undefined) throw new Error(`Missing window at index ${index}`)
  return window
}

function dateOfWindow(windows: UsageWindows, timezone: string, index: number): string {
  return formatLocalDate(timezone, windowAt(windows, index).start)
}

function activityEntries(dates: string[]): Array<{ date: string; steps: number }> {
  return dates.map((date) => ({ date, steps: 1 }))
}

function windowStatsForInput(input: StatsInput): SessionStatsInfo {
  return statsInfo({
    range: { from: input.from ?? 0, to: input.to ?? 0 },
    steps: 1,
    tokens: tokenInfo({ input: 10 }),
  })
}

function createDeferred<Value>(): Deferred<Value> {
  let resolve: (value: Value) => void = () => undefined
  let reject: (cause: Error) => void = () => undefined
  const promise = new Promise<Value>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function neverSettles<Value>(): Promise<Value> {
  return new Promise<Value>(() => undefined)
}

async function flushTasks(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
}

function countStatsCalls(stats: ReturnType<typeof statsMock>) {
  let whole = 0
  let windows = 0
  for (const call of stats.mock.calls) {
    const input = call[0]
    if (input?.timezone !== undefined) {
      whole += 1
    } else {
      windows += 1
    }
  }
  return { whole, windows }
}

function sumReportTokens(reports: UsageReport[]): UsageTokens {
  let input = 0
  let output = 0
  let reasoning = 0
  let cacheRead = 0
  let cacheWrite = 0
  for (const report of reports) {
    input += report.totals.tokens.input
    output += report.totals.tokens.output
    reasoning += report.totals.tokens.reasoning
    cacheRead += report.totals.tokens.cacheRead
    cacheWrite += report.totals.tokens.cacheWrite
  }
  return { input, output, reasoning, cacheRead, cacheWrite, total: input + output + reasoning + cacheRead + cacheWrite }
}

function findProvider(report: UsageReport, providerId: string): UsageProvider {
  const provider = report.providers.find((item) => item.providerId === providerId)
  if (provider === undefined) throw new Error(`Missing provider ${providerId}`)
  return provider
}

function findModel(provider: UsageProvider, modelId: string) {
  const model = provider.models.find((item) => item.modelId === modelId)
  if (model === undefined) throw new Error(`Missing model ${modelId}`)
  return model
}

function requireNumber(value: number | null): number {
  if (value === null) throw new Error('Expected a number')
  return value
}

function mergeBuckets(reports: UsageReport[]): UsageBucket[] {
  const first = reports[0]
  if (first === undefined) return []
  const merged: UsageBucket[] = []
  for (let index = 0; index < first.buckets.length; index++) {
    const template = first.buckets[index]
    if (template === undefined) throw new Error('Missing bucket')
    let steps = 0
    let cost = 0
    let tokens = 0
    const providerMap = new Map<string, ProviderRow>()
    for (const report of reports) {
      const bucket = report.buckets[index]
      if (bucket === undefined) throw new Error('Missing bucket')
      steps += bucket.steps
      cost += bucket.cost
      tokens += bucket.tokens
      for (const row of bucket.providers) {
        const existing = providerMap.get(row.providerId)
        if (existing !== undefined) {
          existing.cost += row.cost
          existing.tokens += row.tokens
        } else {
          providerMap.set(row.providerId, { providerId: row.providerId, cost: row.cost, tokens: row.tokens })
        }
      }
    }
    const providers = Array.from(providerMap.values())
    providers.sort((left, right) => {
      if (right.tokens !== left.tokens) return right.tokens - left.tokens
      if (left.providerId < right.providerId) return -1
      if (left.providerId > right.providerId) return 1
      return 0
    })
    merged.push({ start: template.start, end: template.end, steps, cost, tokens, providers })
  }
  return merged
}

afterEach(() => {
  vi.useRealTimers()
})

describe('UsageService', () => {
  it('builds report shape and range bars matching buildUsageWindows', async () => {
    const ranges: UsageRange[] = ['24h', '7d', '30d', '90d']
    for (const range of ranges) {
      const client = makeClient()
      const { registry } = createFixture(client)
      const service = new UsageService(registry, () => NOW)
      const report = available(await service.getReport({ range, timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }))
      const expected = buildUsageWindows(range, UTC, NOW)
      expect(report.serverId).toBe(LOCAL_OPENCODE_SERVER_ID)
      expect(report.servers).toEqual([{ serverId: LOCAL_OPENCODE_SERVER_ID, name: LOCAL_NAME, status: 'available' }])
      expect(report.range).toBe(range)
      expect(report.timezone).toBe(UTC)
      expect(report.bucketUnit).toBe(expected.unit)
      expect(report.from).toBe(expected.from)
      expect(report.to).toBe(expected.to)
      expect(report.buckets).toHaveLength(expected.windows.length)
      for (let index = 0; index < expected.windows.length; index++) {
        const window = windowAt(expected, index)
        const bucket = report.buckets[index]
        if (bucket === undefined) throw new Error('Missing bucket')
        expect(bucket).toEqual({ start: window.start, end: window.end, steps: 0, cost: 0, tokens: 0, providers: [] })
      }
      expect(report.totals.activeBuckets).toBe(0)
      expect(report.totals.tokensPerActiveBucket).toBeNull()
      expect(report.providers).toEqual([])
      expect(report.other).toBeNull()
      expect(report.filterOptions).toEqual([])
    }
  })

  it('returns totals, providers, other, filter options and cache savings from stats and catalog', async () => {
    const windows = buildUsageWindows('7d', UTC, NOW)
    const todayIndex = windows.windows.length - 1
    const todayDate = formatLocalDate(UTC, NOW)
    const whole = statsInfo({
      range: { from: windows.from, to: windows.to },
      sessions: 5,
      subagents: 2,
      steps: 2,
      cost: 0.8,
      tokens: tokenInfo({ input: 100, output: 50, cacheRead: 1000 }),
      activity: [{ date: todayDate, steps: 1 }],
      models: [
        modelUsage({
          model: { providerID: 'openai', id: 'gpt' },
          steps: 1,
          cost: 0.5,
          tokens: tokenInfo({ input: 80, output: 40, cacheRead: 1000 }),
        }),
      ],
    })
    const windowStats = new Map<number, SessionStatsInfo>()
    windowStats.set(windowAt(windows, todayIndex).start, whole)
    const stats = windowedStatsMock(whole, windowStats)
    const client = makeClient({
      stats,
      models: [pricedModel('openai', 'gpt', 'GPT-5 mini', 10, 20, 1, 2)],
      providers: [providerFixture({ id: 'openai', name: 'OpenAI' })],
    })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => NOW)
    const report = available(await service.getReport({ range: '7d', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }))

    expect(report.totals.steps).toBe(2)
    expect(report.totals.cost).toBeCloseTo(0.8)
    expect(report.totals.tokens).toEqual({ input: 100, output: 50, reasoning: 0, cacheRead: 1000, cacheWrite: 0, total: 1150 })
    expect(report.totals.sessions).toBe(5)
    expect(report.totals.subagents).toBe(2)
    expect(report.totals.activeBuckets).toBe(1)
    expect(report.totals.tokensPerActiveBucket).toBe(1150)
    expect(report.totals.unpricedTokenShare).toBe(0)
    expect(report.totals.cacheSavings.usd).toBeCloseTo(0.009)
    expect(report.totals.cacheSavings.multiplier).toBeCloseTo(10)
    expect(report.totals.cacheSavings.unpricedShare).toBe(0)

    expect(report.providers).toHaveLength(1)
    const provider = findProvider(report, 'openai')
    expect(provider.name).toBe('OpenAI')
    expect(provider.priced).toBe(true)
    expect(provider.steps).toBe(1)
    expect(provider.cost).toBeCloseTo(0.5)
    expect(provider.tokens.total).toBe(1120)
    const model = findModel(provider, 'gpt')
    expect(model.name).toBe('GPT-5 mini')
    expect(model.steps).toBe(1)
    expect(model.cost).toBeCloseTo(0.5)
    expect(model.tokens.total).toBe(1120)

    expect(report.other).not.toBeNull()
    if (report.other === null) throw new Error('Expected other figures')
    expect(report.other.steps).toBe(1)
    expect(report.other.cost).toBeCloseTo(0.3)
    expect(report.other.tokens).toEqual({ input: 20, output: 10, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 30 })
    expect(provider.tokens.total + report.other.tokens.total).toBe(report.totals.tokens.total)
    expect(provider.cost + report.other.cost).toBeCloseTo(report.totals.cost)
    expect(provider.steps + report.other.steps).toBe(report.totals.steps)

    expect(report.filterOptions).toEqual([
      { providerId: 'openai', name: 'OpenAI', models: [{ modelId: 'gpt', name: 'GPT-5 mini' }] },
    ])

    let bucketSteps = 0
    let bucketCost = 0
    let bucketTokens = 0
    for (const bucket of report.buckets) {
      bucketSteps += bucket.steps
      bucketCost += bucket.cost
      bucketTokens += bucket.tokens
    }
    expect(bucketSteps).toBe(report.totals.steps)
    expect(bucketCost).toBeCloseTo(report.totals.cost)
    expect(bucketTokens).toBe(report.totals.tokens.total)

    const todayBucket = report.buckets[todayIndex]
    if (todayBucket === undefined) throw new Error('Missing today bucket')
    expect(todayBucket.steps).toBe(2)
    expect(todayBucket.cost).toBeCloseTo(0.8)
    expect(todayBucket.tokens).toBe(1150)
    expect(todayBucket.providers).toEqual([{ providerId: 'openai', cost: 0.5, tokens: 1120 }])
  })

  it('filters by provider, by model, and by both while keeping full filter options', async () => {
    const windows = buildUsageWindows('7d', UTC, NOW)
    const todayIndex = windows.windows.length - 1
    const openaiUsage = modelUsage({
      model: { providerID: 'openai', id: 'gpt' },
      steps: 2,
      cost: 1,
      tokens: tokenInfo({ input: 100, output: 50, cacheRead: 200 }),
    })
    const anthropicUsage = modelUsage({
      model: { providerID: 'anthropic', id: 'claude' },
      steps: 3,
      cost: 2,
      tokens: tokenInfo({ input: 200, output: 100, cacheRead: 300 }),
    })
    const whole = statsInfo({
      range: { from: windows.from, to: windows.to },
      sessions: 4,
      subagents: 1,
      steps: 5,
      cost: 3,
      tokens: tokenInfo({ input: 300, output: 150, cacheRead: 500 }),
      activity: [{ date: formatLocalDate(UTC, NOW), steps: 5 }],
      models: [openaiUsage, anthropicUsage],
    })
    const windowStats = new Map<number, SessionStatsInfo>()
    windowStats.set(windowAt(windows, todayIndex).start, whole)
    const client = makeClient({
      stats: windowedStatsMock(whole, windowStats),
      models: [
        pricedModel('openai', 'gpt', 'GPT-5 mini', 10, 20, 1, 2),
        pricedModel('anthropic', 'claude', 'Claude', 20, 30, 2, 4),
      ],
      providers: [
        providerFixture({ id: 'openai', name: 'OpenAI' }),
        providerFixture({ id: 'anthropic', name: 'Anthropic' }),
      ],
    })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => NOW)
    const base = { range: '7d' as const, timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }

    const providerReport = available(await service.getReport({ ...base, providers: ['openai'] }))
    expect(providerReport.totals.steps).toBe(2)
    expect(providerReport.totals.cost).toBeCloseTo(1)
    expect(providerReport.totals.tokens).toEqual({ input: 100, output: 50, reasoning: 0, cacheRead: 200, cacheWrite: 0, total: 350 })
    expect(providerReport.totals.sessions).toBeNull()
    expect(providerReport.totals.subagents).toBeNull()
    expect(providerReport.other).toBeNull()
    expect(providerReport.providers).toHaveLength(1)
    expect(findModel(findProvider(providerReport, 'openai'), 'gpt').tokens.total).toBe(350)
    expect(providerReport.buckets[todayIndex]?.providers).toEqual([{ providerId: 'openai', cost: 1, tokens: 350 }])
    expect(providerReport.buckets[todayIndex]?.steps).toBe(2)
    expect(providerReport.totals.cacheSavings.usd).toBeCloseTo(0.0018)
    expect(providerReport.filterOptions).toHaveLength(2)

    const modelReport = available(
      await service.getReport({ ...base, models: [{ providerID: 'anthropic', id: 'claude' }] }),
    )
    expect(modelReport.totals.steps).toBe(3)
    expect(modelReport.totals.cost).toBeCloseTo(2)
    expect(modelReport.totals.tokens).toEqual({ input: 200, output: 100, reasoning: 0, cacheRead: 300, cacheWrite: 0, total: 600 })
    expect(modelReport.totals.sessions).toBeNull()
    expect(modelReport.totals.subagents).toBeNull()
    expect(modelReport.other).toBeNull()
    expect(modelReport.providers).toHaveLength(1)
    expect(findModel(findProvider(modelReport, 'anthropic'), 'claude').tokens.total).toBe(600)
    expect(modelReport.buckets[todayIndex]?.providers).toEqual([{ providerId: 'anthropic', cost: 2, tokens: 600 }])
    expect(modelReport.filterOptions).toHaveLength(2)

    const bothReport = available(
      await service.getReport({
        ...base,
        providers: ['openai'],
        models: [{ providerID: 'anthropic', id: 'claude' }],
      }),
    )
    expect(bothReport.totals.steps).toBe(5)
    expect(bothReport.totals.cost).toBeCloseTo(3)
    expect(bothReport.totals.tokens.total).toBe(950)
    expect(bothReport.totals.sessions).toBeNull()
    expect(bothReport.totals.subagents).toBeNull()
    expect(bothReport.other).toBeNull()
    expect(bothReport.providers).toHaveLength(2)
    expect(bothReport.buckets[todayIndex]?.steps).toBe(5)
    expect(bothReport.buckets[todayIndex]?.tokens).toBe(950)
    expect(bothReport.buckets[todayIndex]?.providers).toEqual([
      { providerId: 'anthropic', cost: 2, tokens: 600 },
      { providerId: 'openai', cost: 1, tokens: 350 },
    ])
    expect(bothReport.filterOptions).toEqual([
      { providerId: 'anthropic', name: 'Anthropic', models: [{ modelId: 'claude', name: 'Claude' }] },
      { providerId: 'openai', name: 'OpenAI', models: [{ modelId: 'gpt', name: 'GPT-5 mini' }] },
    ])
  })

  it('combines local and enabled linked servers sorted by name as sums of single-server reports', async () => {
    const windows = buildUsageWindows('7d', UTC, NOW)
    const todayStart = windowAt(windows, 6).start
    const yesterdayStart = windowAt(windows, 5).start
    const localWhole = statsInfo({
      range: { from: windows.from, to: windows.to },
      sessions: 1,
      subagents: 0,
      steps: 1,
      cost: 0.5,
      tokens: tokenInfo({ input: 120, output: 50, cacheRead: 100 }),
      activity: [{ date: dateOfWindow(windows, UTC, 6), steps: 1 }],
      models: [
        modelUsage({
          model: { providerID: 'openai', id: 'gpt' },
          steps: 1,
          cost: 0.5,
          tokens: tokenInfo({ input: 100, output: 50, cacheRead: 100 }),
        }),
      ],
    })
    const alphaWhole = statsInfo({
      range: { from: windows.from, to: windows.to },
      sessions: 2,
      subagents: 1,
      steps: 2,
      cost: 1.5,
      tokens: tokenInfo({ input: 200, output: 100, cacheRead: 200 }),
      activity: [{ date: dateOfWindow(windows, UTC, 5), steps: 2 }],
      models: [
        modelUsage({
          model: { providerID: 'openai', id: 'gpt' },
          steps: 2,
          cost: 1.5,
          tokens: tokenInfo({ input: 200, output: 100, cacheRead: 200 }),
        }),
      ],
    })
    const zetaWhole = statsInfo({
      range: { from: windows.from, to: windows.to },
      sessions: 3,
      subagents: 2,
      steps: 3,
      cost: 2,
      tokens: tokenInfo({ input: 300, output: 150, cacheRead: 300 }),
      activity: [{ date: dateOfWindow(windows, UTC, 6), steps: 3 }],
      models: [
        modelUsage({
          model: { providerID: 'openai', id: 'gpt' },
          steps: 3,
          cost: 2,
          tokens: tokenInfo({ input: 300, output: 150, cacheRead: 300 }),
        }),
      ],
    })
    const catalogModels = [pricedModel('openai', 'gpt', 'GPT-5 mini', 10, 20, 1, 2)]
    const catalogProviders = [providerFixture({ id: 'openai', name: 'OpenAI' })]
    const localWindows = new Map<number, SessionStatsInfo>()
    localWindows.set(todayStart, localWhole)
    const alphaWindows = new Map<number, SessionStatsInfo>()
    alphaWindows.set(yesterdayStart, alphaWhole)
    const zetaWindows = new Map<number, SessionStatsInfo>()
    zetaWindows.set(todayStart, zetaWhole)
    const localStats = windowedStatsMock(localWhole, localWindows)
    const alphaStats = windowedStatsMock(alphaWhole, alphaWindows)
    const zetaStats = windowedStatsMock(zetaWhole, zetaWindows)
    const localClient = makeClient({ stats: localStats, models: catalogModels, providers: catalogProviders })
    const alphaClient = makeClient({ stats: alphaStats, models: catalogModels, providers: catalogProviders })
    const zetaClient = makeClient({ stats: zetaStats, models: catalogModels, providers: catalogProviders })
    const betaInfo = vi.fn<InfoFn>(async () => ({ version: '2.0.15', pid: 1, urls: [], paths: { tmp: '/tmp' } }))
    const betaStats = statsMock(() => statsInfo())
    const betaClient = makeClient({ info: betaInfo, stats: betaStats })
    const { registry, ids } = createFixture(localClient, [
      { name: 'Zeta', client: zetaClient },
      { name: 'Beta', enabled: false, client: betaClient },
      { name: 'Alpha', client: alphaClient },
    ])
    const alphaId = requireId(ids, 'Alpha')
    const zetaId = requireId(ids, 'Zeta')
    const service = new UsageService(registry, () => NOW)
    const combined = available(
      await service.getReport({ range: '7d', timezone: UTC, serverId: USAGE_ALL_SERVERS_ID }),
    )

    expect(combined.servers).toEqual([
      { serverId: LOCAL_OPENCODE_SERVER_ID, name: LOCAL_NAME, status: 'available' },
      { serverId: alphaId, name: 'Alpha', status: 'available' },
      { serverId: zetaId, name: 'Zeta', status: 'available' },
    ])
    expect(betaStats).not.toHaveBeenCalled()
    expect(betaInfo).not.toHaveBeenCalled()
    expect(countStatsCalls(localStats)).toEqual({ whole: 1, windows: 1 })
    expect(countStatsCalls(alphaStats)).toEqual({ whole: 1, windows: 1 })
    expect(countStatsCalls(zetaStats)).toEqual({ whole: 1, windows: 1 })

    const localReport = available(await service.getReport({ range: '7d', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }))
    const alphaReport = available(await service.getReport({ range: '7d', timezone: UTC, serverId: alphaId }))
    const zetaReport = available(await service.getReport({ range: '7d', timezone: UTC, serverId: zetaId }))
    const singles = [localReport, alphaReport, zetaReport]

    expect(combined.totals.steps).toBe(6)
    expect(combined.totals.cost).toBeCloseTo(4)
    expect(combined.totals.tokens).toEqual(sumReportTokens(singles))
    expect(combined.totals.sessions).toBe(6)
    expect(combined.totals.subagents).toBe(3)
    expect(combined.totals.activeBuckets).toBe(2)
    expect(combined.totals.tokensPerActiveBucket).toBeCloseTo(combined.totals.tokens.total / 2)

    const combinedProvider = findProvider(combined, 'openai')
    const combinedModel = findModel(combinedProvider, 'gpt')
    let singleSteps = 0
    let singleCost = 0
    let singleTokens = 0
    let singleUsd = 0
    for (const single of singles) {
      const provider = findProvider(single, 'openai')
      const model = findModel(provider, 'gpt')
      singleSteps += model.steps
      singleCost += model.cost
      singleTokens += model.tokens.total
      singleUsd += requireNumber(single.totals.cacheSavings.usd)
    }
    expect(combined.providers).toHaveLength(1)
    expect(combinedProvider.models).toHaveLength(1)
    expect(combinedModel.steps).toBe(singleSteps)
    expect(combinedModel.cost).toBeCloseTo(singleCost)
    expect(combinedModel.tokens.total).toBe(singleTokens)
    expect(combinedProvider.steps).toBe(singleSteps)
    expect(combinedProvider.cost).toBeCloseTo(singleCost)
    expect(combinedProvider.tokens.total).toBe(singleTokens)
    expect(combined.totals.cacheSavings.usd).toBeCloseTo(singleUsd)
    expect(combined.totals.cacheSavings.multiplier).toBeCloseTo(10)
    expect(combined.other).not.toBeNull()
    if (combined.other === null) throw new Error('Expected combined other figures')
    expect(combined.other.tokens).toEqual({ input: 20, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 20 })
    expect(combinedProvider.steps + combined.other.steps).toBe(combined.totals.steps)
    expect(combinedProvider.cost + combined.other.cost).toBeCloseTo(combined.totals.cost)
    expect(combinedProvider.tokens.total + combined.other.tokens.total).toBe(combined.totals.tokens.total)

    expect(combined.buckets).toEqual(mergeBuckets(singles))
    expect(combined.filterOptions).toEqual([
      { providerId: 'openai', name: 'OpenAI', models: [{ modelId: 'gpt', name: 'GPT-5 mini' }] },
    ])
  })

  it('uses each server own catalog prices and merges provider rows across servers', async () => {
    const windows = buildUsageWindows('7d', UTC, NOW)
    const todayStart = windowAt(windows, 6).start
    const gptUsage = modelUsage({
      model: { providerID: 'openai', id: 'gpt' },
      steps: 1,
      cost: 0.5,
      tokens: tokenInfo({ cacheRead: 1000 }),
    })
    const claudeUsage = modelUsage({
      model: { providerID: 'anthropic', id: 'claude' },
      steps: 1,
      cost: 0.25,
      tokens: tokenInfo({ input: 100 }),
    })
    const whole = statsInfo({
      range: { from: windows.from, to: windows.to },
      sessions: 1,
      steps: 2,
      cost: 0.75,
      tokens: tokenInfo({ input: 100, cacheRead: 1000 }),
      activity: [{ date: formatLocalDate(UTC, NOW), steps: 2 }],
      models: [gptUsage, claudeUsage],
    })
    const windowMap = new Map<number, SessionStatsInfo>()
    windowMap.set(todayStart, whole)
    const localClient = makeClient({
      stats: windowedStatsMock(whole, windowMap),
      models: [
        pricedModel('openai', 'gpt', 'GPT-5 mini', 10, 20, 1, 2),
        pricedModel('anthropic', 'claude', 'Claude', 5, 10, 0.5, 1),
      ],
      providers: [
        providerFixture({ id: 'openai', name: 'OpenAI' }),
        providerFixture({ id: 'anthropic', name: 'Anthropic' }),
      ],
    })
    const remoteClient = makeClient({
      stats: windowedStatsMock(whole, windowMap),
      models: [
        pricedModel('openai', 'gpt', 'GPT-5 mini', 30, 20, 6, 2),
        pricedModel('anthropic', 'claude', 'Claude', 5, 10, 0.5, 1),
      ],
      providers: [
        providerFixture({ id: 'openai', name: 'OpenAI' }),
        providerFixture({ id: 'anthropic', name: 'Anthropic' }),
      ],
    })
    const { registry, ids } = createFixture(localClient, [{ name: 'Remote', client: remoteClient }])
    const remoteId = requireId(ids, 'Remote')
    const service = new UsageService(registry, () => NOW)
    const combined = available(await service.getReport({ range: '7d', timezone: UTC, serverId: USAGE_ALL_SERVERS_ID }))

    const openai = findProvider(combined, 'openai')
    const gpt = findModel(openai, 'gpt')
    expect(combined.providers).toHaveLength(2)
    expect(openai.models).toHaveLength(1)
    expect(gpt.steps).toBe(2)
    expect(gpt.cost).toBeCloseTo(1)
    expect(gpt.tokens.total).toBe(2000)
    const anthropic = findProvider(combined, 'anthropic')
    const claude = findModel(anthropic, 'claude')
    expect(anthropic.models).toHaveLength(1)
    expect(claude.steps).toBe(2)
    expect(claude.cost).toBeCloseTo(0.5)
    expect(claude.tokens.total).toBe(200)

    const localReport = available(await service.getReport({ range: '7d', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }))
    const remoteReport = available(await service.getReport({ range: '7d', timezone: UTC, serverId: remoteId }))
    expect(requireNumber(localReport.totals.cacheSavings.usd)).toBeCloseTo(0.009)
    expect(requireNumber(remoteReport.totals.cacheSavings.usd)).toBeCloseTo(0.024)
    expect(requireNumber(combined.totals.cacheSavings.usd)).toBeCloseTo(0.033)
    expect(requireNumber(localReport.totals.cacheSavings.usd) + requireNumber(remoteReport.totals.cacheSavings.usd)).toBeCloseTo(0.033)
    expect(requireNumber(combined.totals.cacheSavings.multiplier)).toBeCloseTo(40 / 7)

    const filtered = available(
      await service.getReport({ range: '7d', timezone: UTC, serverId: USAGE_ALL_SERVERS_ID, providers: ['openai'] }),
    )
    expect(filtered.totals.steps).toBe(2)
    expect(filtered.totals.cost).toBeCloseTo(1)
    expect(filtered.totals.tokens.total).toBe(2000)
    expect(filtered.totals.sessions).toBeNull()
    expect(filtered.totals.subagents).toBeNull()
    expect(filtered.other).toBeNull()
    expect(filtered.providers).toHaveLength(1)
    expect(findProvider(filtered, 'openai').models).toHaveLength(1)
    const todayBucket = filtered.buckets[6]
    if (todayBucket === undefined) throw new Error('Missing today bucket')
    expect(todayBucket.steps).toBe(2)
    expect(todayBucket.cost).toBeCloseTo(1)
    expect(todayBucket.tokens).toBe(2000)
    expect(todayBucket.providers).toEqual([{ providerId: 'openai', cost: 1, tokens: 2000 }])
    expect(filtered.filterOptions).toEqual([
      { providerId: 'openai', name: 'OpenAI', models: [{ modelId: 'gpt', name: 'GPT-5 mini' }] },
      { providerId: 'anthropic', name: 'Anthropic', models: [{ modelId: 'claude', name: 'Claude' }] },
    ])
  })

  it('all without linked servers equals the local report', async () => {
    const windows = buildUsageWindows('7d', UTC, NOW)
    const whole = statsInfo({
      range: { from: windows.from, to: windows.to },
      sessions: 1,
      steps: 1,
      cost: 0.5,
      tokens: tokenInfo({ input: 10 }),
      activity: [{ date: formatLocalDate(UTC, NOW), steps: 1 }],
      models: [modelUsage({ model: { providerID: 'openai', id: 'gpt' }, steps: 1, cost: 0.5, tokens: tokenInfo({ input: 10 }) })],
    })
    const windowMap = new Map<number, SessionStatsInfo>()
    windowMap.set(windowAt(windows, 6).start, whole)
    const client = makeClient({
      stats: windowedStatsMock(whole, windowMap),
      models: [pricedModel('openai', 'gpt', 'GPT-5 mini', 10, 20, 1, 2)],
      providers: [providerFixture()],
    })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => NOW)
    const localReport = available(await service.getReport({ range: '7d', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }))
    const allReport = available(await service.getReport({ range: '7d', timezone: UTC, serverId: USAGE_ALL_SERVERS_ID }))
    expect(allReport.serverId).toBe(USAGE_ALL_SERVERS_ID)
    expect(localReport.serverId).toBe(LOCAL_OPENCODE_SERVER_ID)
    expect(allReport.servers).toEqual(localReport.servers)
    expect(allReport.range).toBe(localReport.range)
    expect(allReport.timezone).toBe(localReport.timezone)
    expect(allReport.bucketUnit).toBe(localReport.bucketUnit)
    expect(allReport.from).toBe(localReport.from)
    expect(allReport.to).toBe(localReport.to)
    expect(allReport.totals).toEqual(localReport.totals)
    expect(allReport.buckets).toEqual(localReport.buckets)
    expect(allReport.providers).toEqual(localReport.providers)
    expect(allReport.other).toEqual(localReport.other)
    expect(allReport.filterOptions).toEqual(localReport.filterOptions)
  })

  it('maps single-server failures to exact unavailable messages', async () => {
    const cases: FailureCase[] = [
      {
        cause: () => new ClientError('Transport', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) }),
        reason: 'unreachable',
        message: `${LOCAL_NAME} could not be reached.`,
      },
      {
        cause: () => new ClientError('Transport', { cause: { name: 'TimeoutError' } }),
        reason: 'timeout',
        message: `${LOCAL_NAME} took too long to answer.`,
      },
      {
        cause: () => new ClientError('UnexpectedStatus', { cause: { status: 404 } }),
        reason: 'unsupported',
        message: `${LOCAL_NAME} does not provide usage statistics.`,
      },
      {
        cause: () => new Error('boom failure'),
        reason: 'error',
        message: `${LOCAL_NAME} returned an error.`,
        logText: 'boom failure',
      },
    ]
    for (const failure of cases) {
      const info = vi.fn<InfoFn>(async () => {
        throw failure.cause()
      })
      const stats = statsMock(() => statsInfo())
      const client = makeClient({ info, stats })
      const { registry } = createFixture(client)
      const service = new UsageService(registry, () => NOW)
      const response = await service.getReport({ range: '7d', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID })
      expect(response).toEqual({
        status: 'unavailable',
        serverId: LOCAL_OPENCODE_SERVER_ID,
        servers: [
          {
            serverId: LOCAL_OPENCODE_SERVER_ID,
            name: LOCAL_NAME,
            status: 'unavailable',
            reason: failure.reason,
            message: failure.message,
          },
        ],
      })
      expect(stats).not.toHaveBeenCalled()
      if (failure.logText !== undefined) {
        const entries = readManagerLogEntries({ level: 'warn' }).entries
        expect(entries.some((entry) => entry.message.includes(failure.logText ?? ''))).toBe(true)
      }
    }
  })

  it('rejects unknown or disabled server ids with not-found errors', async () => {
    const disabledClient = makeClient()
    const { registry, ids } = createFixture(makeClient(), [{ name: 'Disabled', enabled: false, client: disabledClient }])
    const disabledId = requireId(ids, 'Disabled')
    const service = new UsageService(registry, () => NOW)
    const unknown = service.getReport({ range: '7d', timezone: UTC, serverId: 'srv_missing' })
    await expect(unknown).rejects.toBeInstanceOf(OpenCodeServerNotFoundError)
    await expect(unknown).rejects.toMatchObject({
      name: 'OpenCodeServerNotFoundError',
      status: 404,
      message: 'OpenCode server not found: srv_missing',
    })
    const disabled = service.getReport({ range: '7d', timezone: UTC, serverId: disabledId })
    await expect(disabled).rejects.toBeInstanceOf(OpenCodeServerNotFoundError)
    await expect(disabled).rejects.toMatchObject({
      name: 'OpenCodeServerNotFoundError',
      status: 404,
      message: `OpenCode server is disabled: ${disabledId}`,
    })
  })

  it('keeps available servers in all reports when another server is unavailable', async () => {
    const windows = buildUsageWindows('7d', UTC, NOW)
    const whole = statsInfo({
      range: { from: windows.from, to: windows.to },
      sessions: 2,
      subagents: 1,
      steps: 1,
      cost: 0.5,
      tokens: tokenInfo({ input: 10 }),
      activity: [{ date: formatLocalDate(UTC, NOW), steps: 1 }],
      models: [modelUsage({ model: { providerID: 'openai', id: 'gpt' }, steps: 1, cost: 0.5, tokens: tokenInfo({ input: 10 }) })],
    })
    const windowMap = new Map<number, SessionStatsInfo>()
    windowMap.set(windowAt(windows, 6).start, whole)
    const localClient = makeClient({
      stats: windowedStatsMock(whole, windowMap),
      models: [pricedModel('openai', 'gpt', 'GPT-5 mini', 10, 20, 1, 2)],
      providers: [providerFixture()],
    })
    const downStats = statsMock(() => statsInfo())
    const downClient = makeClient({
      info: vi.fn<InfoFn>(async () => {
        throw new ClientError('Transport', { cause: { name: 'TimeoutError' } })
      }),
      stats: downStats,
    })
    const brokenStats = statsMock(() => statsInfo())
    const brokenClient = makeClient({
      info: vi.fn<InfoFn>(async () => {
        throw new ClientError('UnexpectedStatus', { cause: { status: 404 } })
      }),
      stats: brokenStats,
    })
    const { registry, ids } = createFixture(localClient, [
      { name: 'Down', client: downClient },
      { name: 'Broken', client: brokenClient },
    ])
    const downId = requireId(ids, 'Down')
    const brokenId = requireId(ids, 'Broken')
    const service = new UsageService(registry, () => NOW)
    const combined = available(await service.getReport({ range: '7d', timezone: UTC, serverId: USAGE_ALL_SERVERS_ID }))
    expect(combined.servers).toEqual([
      { serverId: LOCAL_OPENCODE_SERVER_ID, name: LOCAL_NAME, status: 'available' },
      { serverId: brokenId, name: 'Broken', status: 'unavailable', reason: 'unsupported', message: 'Broken does not provide usage statistics.' },
      { serverId: downId, name: 'Down', status: 'unavailable', reason: 'timeout', message: 'Down took too long to answer.' },
    ])
    expect(downStats).not.toHaveBeenCalled()
    expect(brokenStats).not.toHaveBeenCalled()
    const localReport = available(await service.getReport({ range: '7d', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }))
    expect(combined.totals).toEqual(localReport.totals)
    expect(combined.buckets).toEqual(localReport.buckets)
    expect(combined.providers).toEqual(localReport.providers)
    expect(combined.other).toEqual(localReport.other)
  })

  it('returns unavailable naming every server when none are available in all reports', async () => {
    const localClient = makeClient({
      info: vi.fn<InfoFn>(async () => {
        throw new Error('local exploded')
      }),
    })
    const offlineClient = makeClient({
      info: vi.fn<InfoFn>(async () => {
        throw new ClientError('Transport', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) })
      }),
    })
    const { registry, ids } = createFixture(localClient, [{ name: 'Offline', client: offlineClient }])
    const offlineId = requireId(ids, 'Offline')
    const service = new UsageService(registry, () => NOW)
    const response = await service.getReport({ range: '7d', timezone: UTC, serverId: USAGE_ALL_SERVERS_ID })
    expect(response).toEqual({
      status: 'unavailable',
      serverId: USAGE_ALL_SERVERS_ID,
      servers: [
        {
          serverId: LOCAL_OPENCODE_SERVER_ID,
          name: LOCAL_NAME,
          status: 'unavailable',
          reason: 'error',
          message: `${LOCAL_NAME} returned an error.`,
        },
        {
          serverId: offlineId,
          name: 'Offline',
          status: 'unavailable',
          reason: 'unreachable',
          message: 'Offline could not be reached.',
        },
      ],
    })
    const entries = readManagerLogEntries({ level: 'warn' }).entries
    expect(entries.some((entry) => entry.message.includes('local exploded'))).toBe(true)
  })

  it('shares one upstream window call between concurrent identical reports', async () => {
    const windows = buildUsageWindows('7d', UTC, NOW)
    const whole = statsInfo({
      range: { from: windows.from, to: windows.to },
      steps: 1,
      tokens: tokenInfo({ input: 10 }),
      activity: [{ date: formatLocalDate(UTC, NOW), steps: 1 }],
      models: [modelUsage({ model: { providerID: 'openai', id: 'gpt' }, steps: 1, tokens: tokenInfo({ input: 10 }) })],
    })
    const windowMap = new Map<number, SessionStatsInfo>()
    windowMap.set(windowAt(windows, 6).start, whole)
    const stats = windowedStatsMock(whole, windowMap)
    const client = makeClient({ stats, models: [modelInfo({ id: 'gpt', modelID: 'gpt', providerID: 'openai', name: 'GPT' })] })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => NOW)
    const request = { range: '7d' as const, timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }
    const [first, second] = await Promise.all([service.getReport(request), service.getReport(request)])
    const firstReport = available(first)
    const secondReport = available(second)
    expect(firstReport).toEqual(secondReport)
    expect(countStatsCalls(stats)).toEqual({ whole: 1, windows: 1 })
    expect(stats.mock.calls).toHaveLength(2)
  })

  it('does not cache failed statistics calls and retries upstream', async () => {
    const windows = buildUsageWindows('7d', UTC, NOW)
    const whole = statsInfo({
      range: { from: windows.from, to: windows.to },
      steps: 1,
      tokens: tokenInfo({ input: 10 }),
      activity: [{ date: formatLocalDate(UTC, NOW), steps: 1 }],
      models: [modelUsage({ model: { providerID: 'openai', id: 'gpt' }, steps: 1, tokens: tokenInfo({ input: 10 }) })],
    })
    const todayWindow = statsInfo({
      range: { from: windowAt(windows, 6).start, to: windowAt(windows, 6).end },
      steps: 1,
      tokens: tokenInfo({ input: 10 }),
      models: [modelUsage({ model: { providerID: 'openai', id: 'gpt' }, steps: 1, tokens: tokenInfo({ input: 10 }) })],
    })
    let windowAttempts = 0
    const stats = statsMock((input) => {
      if (input.timezone !== undefined) return whole
      windowAttempts += 1
      if (windowAttempts === 1) throw new Error('window failed')
      return todayWindow
    })
    const client = makeClient({ stats })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => NOW)
    const request = { range: '7d' as const, timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }
    const first = await service.getReport(request)
    expect(first).toEqual({
      status: 'unavailable',
      serverId: LOCAL_OPENCODE_SERVER_ID,
      servers: [
        {
          serverId: LOCAL_OPENCODE_SERVER_ID,
          name: LOCAL_NAME,
          status: 'unavailable',
          reason: 'error',
          message: `${LOCAL_NAME} returned an error.`,
        },
      ],
    })
    const retry = available(await service.getReport(request))
    expect(retry.totals.steps).toBe(1)
    expect(retry.totals.tokens.total).toBe(10)
    expect(windowAttempts).toBe(2)
    expect(countStatsCalls(stats)).toEqual({ whole: 1, windows: 2 })
  })

  it('bounds concurrent statistics calls within one report and across overlapping reports', async () => {
    const windows = buildUsageWindows('30d', UTC, NOW)
    const activeIndexes = [25, 26, 27, 28, 29]
    const dates: string[] = []
    for (const index of activeIndexes) dates.push(dateOfWindow(windows, UTC, index))
    const whole = statsInfo({
      range: { from: windows.from, to: windows.to },
      steps: 5,
      tokens: tokenInfo({ input: 50 }),
      activity: activityEntries(dates),
    })
    let active = 0
    let maxActive = 0
    let windowStarts = 0
    const pending: PendingStatsCall[] = []
    const stats = vi.fn<StatsFn>((input) => {
      active += 1
      if (active > maxActive) maxActive = active
      const currentInput: StatsInput = input ?? {}
      if (currentInput.timezone !== undefined) {
        return Promise.resolve(whole).finally(() => {
          active -= 1
        })
      }
      windowStarts += 1
      const deferred = createDeferred<SessionStatsInfo>()
      pending.push({ input: currentInput, deferred })
      return deferred.promise.finally(() => {
        active -= 1
      })
    })
    const client = makeClient({ stats })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => NOW)
    const reportPromise = service.getReport({ range: '30d', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID })
    await flushTasks()
    expect(windowStarts).toBe(2)
    expect(pending).toHaveLength(2)
    expect(active).toBe(2)
    expect(maxActive).toBe(2)
    const firstCall = pending.shift()
    if (firstCall === undefined) throw new Error('Expected pending call')
    firstCall.deferred.resolve(windowStatsForInput(firstCall.input))
    await flushTasks()
    expect(windowStarts).toBe(3)
    expect(pending).toHaveLength(2)
    expect(active).toBe(2)
    expect(maxActive).toBe(2)
    let guard = 0
    while (windowStarts < 5 || pending.length > 0) {
      guard += 1
      expect(guard).toBeLessThan(20)
      const batch = pending.splice(0)
      for (const call of batch) call.deferred.resolve(windowStatsForInput(call.input))
      await flushTasks()
      expect(maxActive).toBeLessThanOrEqual(2)
    }
    const report = available(await reportPromise)
    expect(windowStarts).toBe(5)
    expect(maxActive).toBe(2)
    expect(report.totals.steps).toBe(5)
    expect(report.totals.tokens.total).toBe(50)

    const windows7 = buildUsageWindows('7d', UTC, NOW)
    const whole7 = statsInfo({
      range: { from: windows7.from, to: windows7.to },
      steps: 2,
      tokens: tokenInfo({ input: 20 }),
      activity: activityEntries([dateOfWindow(windows7, UTC, 5), dateOfWindow(windows7, UTC, 6)]),
    })
    const windows30 = buildUsageWindows('30d', UTC, NOW)
    const whole30 = statsInfo({
      range: { from: windows30.from, to: windows30.to },
      steps: 3,
      tokens: tokenInfo({ input: 30 }),
      activity: activityEntries([
        dateOfWindow(windows30, UTC, 0),
        dateOfWindow(windows30, UTC, 1),
        dateOfWindow(windows30, UTC, 2),
      ]),
    })
    let activeAcross = 0
    let maxActiveAcross = 0
    let totalStarts = 0
    const pendingAcross: PendingStatsCall[] = []
    const statsAcross = vi.fn<StatsFn>((input) => {
      activeAcross += 1
      totalStarts += 1
      if (activeAcross > maxActiveAcross) maxActiveAcross = activeAcross
      const currentInput: StatsInput = input ?? {}
      const deferred = createDeferred<SessionStatsInfo>()
      pendingAcross.push({ input: currentInput, deferred })
      return deferred.promise.finally(() => {
        activeAcross -= 1
      })
    })
    const clientAcross = makeClient({ stats: statsAcross })
    const fixtureAcross = createFixture(clientAcross)
    const serviceAcross = new UsageService(fixtureAcross.registry, () => NOW)
    let firstDone = false
    let secondDone = false
    const trackedFirst = serviceAcross.getReport({ range: '7d', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }).then((response) => {
      firstDone = true
      return response
    })
    const trackedSecond = serviceAcross.getReport({ range: '30d', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }).then((response) => {
      secondDone = true
      return response
    })
    await flushTasks()
    expect(totalStarts).toBe(2)
    expect(activeAcross).toBe(2)
    let acrossGuard = 0
    while ((!firstDone || !secondDone) && acrossGuard < 50) {
      acrossGuard += 1
      const batch = pendingAcross.splice(0)
      for (const call of batch) {
        const input = call.input
        let resolvedStats = windowStatsForInput(input)
        if (input.timezone !== undefined) {
          resolvedStats = input.from === windows7.from && input.to === windows7.to ? whole7 : whole30
        }
        call.deferred.resolve(resolvedStats)
      }
      await flushTasks()
      expect(maxActiveAcross).toBeLessThanOrEqual(2)
    }
    expect(acrossGuard).toBeLessThan(50)
    const firstReport = available(await trackedFirst)
    const secondReport = available(await trackedSecond)
    expect(firstReport.totals.steps).toBe(2)
    expect(secondReport.totals.steps).toBe(3)
    expect(totalStarts).toBe(7)
    expect(maxActiveAcross).toBe(2)
    expect(pendingAcross).toHaveLength(0)
  })

  it('skips inactive windows in quiet ranges and empty ranges', async () => {
    const windows = buildUsageWindows('30d', UTC, NOW)
    const activeIndexes = [0, 10, 29]
    const dates: string[] = []
    const windowMap = new Map<number, SessionStatsInfo>()
    for (const index of activeIndexes) {
      dates.push(dateOfWindow(windows, UTC, index))
      const window = windowAt(windows, index)
      windowMap.set(
        window.start,
        statsInfo({ range: { from: window.start, to: window.end }, steps: 1, tokens: tokenInfo({ input: 10 }) }),
      )
    }
    const whole = statsInfo({
      range: { from: windows.from, to: windows.to },
      steps: 3,
      tokens: tokenInfo({ input: 30 }),
      activity: activityEntries(dates),
    })
    const stats = windowedStatsMock(whole, windowMap)
    const client = makeClient({ stats })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => NOW)
    const report = available(await service.getReport({ range: '30d', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }))
    expect(stats.mock.calls).toHaveLength(4)
    expect(countStatsCalls(stats)).toEqual({ whole: 1, windows: 3 })
    for (const call of stats.mock.calls) {
      expect(call[0]?.tools).toBe('none')
    }
    const inactiveWindow = windowAt(windows, 1)
    const inactiveBucket = report.buckets[1]
    expect(inactiveBucket).toEqual({
      start: inactiveWindow.start,
      end: inactiveWindow.end,
      steps: 0,
      cost: 0,
      tokens: 0,
      providers: [],
    })
    let activeBuckets = 0
    for (const bucket of report.buckets) {
      if (bucket.steps > 0 || bucket.tokens > 0) activeBuckets += 1
    }
    expect(activeBuckets).toBe(3)
    expect(report.totals.activeBuckets).toBe(3)
    expect(report.totals.tokensPerActiveBucket).toBe(10)

    const emptyStats = windowedStatsMock(statsInfo())
    const emptyClient = makeClient({ stats: emptyStats })
    const emptyFixture = createFixture(emptyClient)
    const emptyService = new UsageService(emptyFixture.registry, () => NOW)
    const emptyReport = available(
      await emptyService.getReport({ range: '7d', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }),
    )
    expect(emptyStats).toHaveBeenCalledTimes(1)
    expect(emptyReport.totals.activeBuckets).toBe(0)
    expect(emptyReport.totals.tokensPerActiveBucket).toBeNull()
    expect(emptyReport.totals.steps).toBe(0)
  })

  it('skips hourly windows on local dates without activity', async () => {
    const windows = buildUsageWindows('24h', UTC, NOW)
    const firstWindow = windowAt(windows, 0)
    const activityDate = formatLocalDate(UTC, firstWindow.start)
    const activeStarts = new Set<number>()
    let expectedActive = 0
    let inactiveWindow: UsageWindow | null = null
    for (const window of windows.windows) {
      const startDate = formatLocalDate(UTC, window.start)
      const endDate = formatLocalDate(UTC, window.end - 1)
      if (startDate === activityDate || endDate === activityDate) {
        activeStarts.add(window.start)
        expectedActive += 1
      } else if (inactiveWindow === null) {
        inactiveWindow = window
      }
    }
    if (inactiveWindow === null) throw new Error('Expected an inactive hourly window')
    const whole = statsInfo({
      range: { from: windows.from, to: windows.to },
      steps: expectedActive,
      tokens: tokenInfo(),
      activity: [{ date: activityDate, steps: expectedActive }],
    })
    const stats = statsMock((input) => {
      if (input.timezone !== undefined) return whole
      return statsInfo({ range: { from: input.from ?? 0, to: input.to ?? 0 }, steps: 1, tokens: tokenInfo() })
    })
    const client = makeClient({ stats })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => NOW)
    const report = available(await service.getReport({ range: '24h', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }))
    expect(countStatsCalls(stats)).toEqual({ whole: 1, windows: expectedActive })
    for (const call of stats.mock.calls) {
      const input = call[0]
      if (input?.timezone === undefined) {
        if (input?.from === undefined || !activeStarts.has(input.from)) {
          throw new Error(`Unexpected window call for ${input?.from}`)
        }
      }
    }
    const inactiveIndex = windows.windows.findIndex((window) => window.start === inactiveWindow.start)
    const inactiveBucket = report.buckets[inactiveIndex]
    expect(inactiveBucket).toEqual({
      start: inactiveWindow.start,
      end: inactiveWindow.end,
      steps: 0,
      cost: 0,
      tokens: 0,
      providers: [],
    })
    expect(report.totals.steps).toBe(expectedActive)
  })

  it('requests skipped windows when whole-range tokens exceed active window totals', async () => {
    const windows = buildUsageWindows('7d', UTC, NOW)
    const todayWindow = windowAt(windows, 6)
    const compactionWindow = windowAt(windows, 0)
    const activeUsage = modelUsage({
      model: { providerID: 'openai', id: 'gpt' },
      steps: 1,
      cost: 0,
      tokens: tokenInfo({ input: 10 }),
    })
    const whole = statsInfo({
      range: { from: windows.from, to: windows.to },
      steps: 1,
      tokens: tokenInfo({ input: 60 }),
      activity: [{ date: formatLocalDate(UTC, NOW), steps: 1 }],
      models: [activeUsage],
    })
    const windowMap = new Map<number, SessionStatsInfo>()
    windowMap.set(
      todayWindow.start,
      statsInfo({
        range: { from: todayWindow.start, to: todayWindow.end },
        steps: 1,
        tokens: tokenInfo({ input: 10 }),
        models: [activeUsage],
      }),
    )
    windowMap.set(
      compactionWindow.start,
      statsInfo({
        range: { from: compactionWindow.start, to: compactionWindow.end },
        steps: 0,
        tokens: tokenInfo({ input: 50 }),
      }),
    )
    const stats = windowedStatsMock(whole, windowMap)
    const client = makeClient({ stats })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => NOW)
    const report = available(await service.getReport({ range: '7d', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }))
    expect(countStatsCalls(stats)).toEqual({ whole: 1, windows: 7 })
    let requestedTokens = 0
    let requestedSteps = 0
    for (const bucket of report.buckets) {
      requestedTokens += bucket.tokens
      requestedSteps += bucket.steps
    }
    expect(requestedTokens).toBe(report.totals.tokens.total)
    expect(requestedTokens).toBe(60)
    expect(requestedSteps).toBe(report.totals.steps)
    const compactionBucket = report.buckets[0]
    if (compactionBucket === undefined) throw new Error('Missing compaction bucket')
    expect(compactionBucket.steps).toBe(0)
    expect(compactionBucket.tokens).toBe(50)
    expect(compactionBucket.providers).toEqual([])
    const todayBucket = report.buckets[6]
    if (todayBucket === undefined) throw new Error('Missing today bucket')
    expect(todayBucket.steps).toBe(1)
    expect(todayBucket.tokens).toBe(10)
    expect(todayBucket.providers).toEqual([{ providerId: 'openai', cost: 0, tokens: 10 }])
    expect(report.other).not.toBeNull()
    if (report.other === null) throw new Error('Expected other figures')
    expect(report.other.tokens).toEqual({ input: 50, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 50 })
  })

  it('applies five-minute TTL to closed windows and fifteen-second TTL to open windows and whole ranges', async () => {
    const windows = buildUsageWindows('7d', UTC, NOW)
    const closedWindow = windowAt(windows, 0)
    let now = NOW
    const wholeClosed = statsInfo({
      range: { from: windows.from, to: windows.to },
      steps: 1,
      tokens: tokenInfo({ input: 10 }),
      activity: [{ date: formatLocalDate(UTC, closedWindow.start), steps: 1 }],
      models: [modelUsage({ model: { providerID: 'openai', id: 'gpt' }, steps: 1, tokens: tokenInfo({ input: 10 }) })],
    })
    const closedMap = new Map<number, SessionStatsInfo>()
    closedMap.set(closedWindow.start, wholeClosed)
    const closedStats = windowedStatsMock(wholeClosed, closedMap)
    const closedClient = makeClient({ stats: closedStats })
    const closedFixture = createFixture(closedClient)
    const closedService = new UsageService(closedFixture.registry, () => now)
    const request = { range: '7d' as const, timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }
    available(await closedService.getReport(request))
    expect(countStatsCalls(closedStats)).toEqual({ whole: 1, windows: 1 })
    now = NOW + 60_000
    available(await closedService.getReport(request))
    expect(countStatsCalls(closedStats)).toEqual({ whole: 2, windows: 1 })
    now = NOW + 300_001
    available(await closedService.getReport(request))
    expect(countStatsCalls(closedStats)).toEqual({ whole: 3, windows: 2 })

    const openWindows = buildUsageWindows('7d', UTC, NOW)
    const todayWindow = windowAt(openWindows, 6)
    let openNow = NOW
    const wholeOpen = statsInfo({
      range: { from: openWindows.from, to: openWindows.to },
      steps: 1,
      tokens: tokenInfo({ input: 10 }),
      activity: [{ date: formatLocalDate(UTC, todayWindow.start), steps: 1 }],
      models: [modelUsage({ model: { providerID: 'openai', id: 'gpt' }, steps: 1, tokens: tokenInfo({ input: 10 }) })],
    })
    const openMap = new Map<number, SessionStatsInfo>()
    openMap.set(todayWindow.start, wholeOpen)
    const openStats = windowedStatsMock(wholeOpen, openMap)
    const openClient = makeClient({ stats: openStats })
    const openFixture = createFixture(openClient)
    const openService = new UsageService(openFixture.registry, () => openNow)
    available(await openService.getReport(request))
    expect(countStatsCalls(openStats)).toEqual({ whole: 1, windows: 1 })
    openNow = NOW + 10_000
    available(await openService.getReport(request))
    expect(countStatsCalls(openStats)).toEqual({ whole: 1, windows: 1 })
    openNow = NOW + 15_001
    available(await openService.getReport(request))
    expect(countStatsCalls(openStats)).toEqual({ whole: 2, windows: 2 })
  })

  it('times out the first info check after five seconds without statistics calls', async () => {
    vi.useFakeTimers()
    const info = vi.fn<InfoFn>(() => neverSettles<Awaited<ReturnType<InfoFn>>>())
    const stats = statsMock(() => statsInfo())
    const client = makeClient({ info, stats })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => NOW)
    let settled: UsageReportResponse | null = null
    const tracked = service.getReport({ range: '7d', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }).then((response) => {
      settled = response
      return response
    })
    await vi.advanceTimersByTimeAsync(4_999)
    expect(settled).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    const response = await tracked
    expect(response).toEqual({
      status: 'unavailable',
      serverId: LOCAL_OPENCODE_SERVER_ID,
      servers: [
        {
          serverId: LOCAL_OPENCODE_SERVER_ID,
          name: LOCAL_NAME,
          status: 'unavailable',
          reason: 'timeout',
          message: `${LOCAL_NAME} took too long to answer.`,
        },
      ],
    })
    expect(stats).not.toHaveBeenCalled()
  })

  it('ends a slow statistics server at the twenty-second deadline while returning other servers', async () => {
    vi.useFakeTimers()
    const windows = buildUsageWindows('7d', UTC, NOW)
    const whole = statsInfo({
      range: { from: windows.from, to: windows.to },
      steps: 1,
      cost: 0.5,
      tokens: tokenInfo({ input: 10 }),
      activity: [{ date: formatLocalDate(UTC, NOW), steps: 1 }],
      models: [modelUsage({ model: { providerID: 'openai', id: 'gpt' }, steps: 1, cost: 0.5, tokens: tokenInfo({ input: 10 }) })],
    })
    const windowMap = new Map<number, SessionStatsInfo>()
    windowMap.set(windowAt(windows, 6).start, whole)
    const fastStats = windowedStatsMock(whole, windowMap)
    const fastClient = makeClient({
      stats: fastStats,
      models: [pricedModel('openai', 'gpt', 'GPT-5 mini', 10, 20, 1, 2)],
      providers: [providerFixture()],
    })
    const localStats = vi.fn<StatsFn>((input) => {
      const currentInput: StatsInput = input ?? {}
      if (currentInput.timezone !== undefined) return neverSettles<SessionStatsInfo>()
      return Promise.resolve(statsInfo())
    })
    const localClient = makeClient({ stats: localStats })
    const { registry, ids } = createFixture(localClient, [{ name: 'Fast', client: fastClient }])
    const fastId = requireId(ids, 'Fast')
    const service = new UsageService(registry, () => NOW)
    let settled: UsageReportResponse | null = null
    const tracked = service.getReport({ range: '7d', timezone: UTC, serverId: USAGE_ALL_SERVERS_ID }).then((response) => {
      settled = response
      return response
    })
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(19_999)
    expect(settled).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    const report = available(await tracked)
    expect(report.servers).toEqual([
      {
        serverId: LOCAL_OPENCODE_SERVER_ID,
        name: LOCAL_NAME,
        status: 'unavailable',
        reason: 'timeout',
        message: `${LOCAL_NAME} took too long to answer.`,
      },
      { serverId: fastId, name: 'Fast', status: 'available' },
    ])
    expect(report.totals.steps).toBe(1)
    expect(report.totals.tokens.total).toBe(10)
    expect(countStatsCalls(fastStats)).toEqual({ whole: 1, windows: 1 })
    expect(localStats).toHaveBeenCalledTimes(1)
  })

  it('reuses completed windows on retry after a deadline timeout', async () => {
    vi.useFakeTimers()
    const windows = buildUsageWindows('7d', UTC, NOW)
    const finishWindow = windowAt(windows, 5)
    const hangWindow = windowAt(windows, 6)
    const finishStats = statsInfo({
      range: { from: finishWindow.start, to: finishWindow.end },
      steps: 1,
      tokens: tokenInfo({ input: 10 }),
      models: [modelUsage({ model: { providerID: 'openai', id: 'gpt' }, steps: 1, tokens: tokenInfo({ input: 10 }) })],
    })
    const hangStats = statsInfo({
      range: { from: hangWindow.start, to: hangWindow.end },
      steps: 1,
      tokens: tokenInfo({ input: 10 }),
      models: [modelUsage({ model: { providerID: 'openai', id: 'gpt' }, steps: 1, tokens: tokenInfo({ input: 10 }) })],
    })
    const whole = statsInfo({
      range: { from: windows.from, to: windows.to },
      steps: 2,
      tokens: tokenInfo({ input: 20 }),
      activity: activityEntries([formatLocalDate(UTC, finishWindow.start), formatLocalDate(UTC, hangWindow.start)]),
      models: [
        modelUsage({
          model: { providerID: 'openai', id: 'gpt' },
          steps: 2,
          tokens: tokenInfo({ input: 20 }),
        }),
      ],
    })
    const hangDeferred = createDeferred<SessionStatsInfo>()
    const stats = vi.fn<StatsFn>((input) => {
      const currentInput: StatsInput = input ?? {}
      if (currentInput.timezone !== undefined) return Promise.resolve(whole)
      if (currentInput.from === finishWindow.start) return Promise.resolve(finishStats)
      if (currentInput.from === hangWindow.start) return hangDeferred.promise
      return Promise.resolve(statsInfo({ range: { from: currentInput.from ?? 0, to: currentInput.to ?? 0 } }))
    })
    const client = makeClient({ stats })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => NOW)
    const request = { range: '7d' as const, timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }
    const timedOutTracked = service.getReport(request)
    await vi.advanceTimersByTimeAsync(20_000)
    const timedOut = await timedOutTracked
    expect(timedOut.status).toBe('unavailable')
    if (timedOut.status !== 'unavailable') throw new Error('Expected timeout')
    const timedOutServer = timedOut.servers[0]
    if (timedOutServer === undefined || timedOutServer.status !== 'unavailable') {
      throw new Error('Expected unavailable server')
    }
    expect(timedOutServer.reason).toBe('timeout')
    expect(stats.mock.calls).toHaveLength(3)
    hangDeferred.resolve(hangStats)
    await vi.advanceTimersByTimeAsync(0)
    const retryTracked = service.getReport(request)
    await vi.advanceTimersByTimeAsync(0)
    const retry = available(await retryTracked)
    expect(stats.mock.calls).toHaveLength(3)
    expect(retry.totals.steps).toBe(2)
    expect(retry.totals.tokens.total).toBe(20)
    const finishBucket = retry.buckets[5]
    const hangBucket = retry.buckets[6]
    if (finishBucket === undefined || hangBucket === undefined) throw new Error('Missing buckets')
    expect(finishBucket.steps).toBe(1)
    expect(finishBucket.tokens).toBe(10)
    expect(hangBucket.steps).toBe(1)
    expect(hangBucket.tokens).toBe(10)
  })

  it('does not start queued statistics calls after a failure or deadline', async () => {
    vi.useFakeTimers()
    const windows = buildUsageWindows('7d', UTC, NOW)
    const activeIndexes = [3, 4, 5, 6]
    const dates: string[] = []
    for (const index of activeIndexes) dates.push(dateOfWindow(windows, UTC, index))
    const whole = statsInfo({
      range: { from: windows.from, to: windows.to },
      steps: 4,
      tokens: tokenInfo({ input: 40 }),
      activity: activityEntries(dates),
    })
    const pendingFailure: PendingStatsCall[] = []
    let failureWindowStarts = 0
    const failureStats = vi.fn<StatsFn>((input) => {
      const currentInput: StatsInput = input ?? {}
      if (currentInput.timezone !== undefined) return Promise.resolve(whole)
      failureWindowStarts += 1
      const deferred = createDeferred<SessionStatsInfo>()
      pendingFailure.push({ input: currentInput, deferred })
      return deferred.promise
    })
    const failureClient = makeClient({ stats: failureStats })
    const failureFixture = createFixture(failureClient)
    const failureService = new UsageService(failureFixture.registry, () => NOW)
    const failurePromise = failureService.getReport({ range: '7d', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID })
    await vi.advanceTimersByTimeAsync(0)
    expect(failureWindowStarts).toBe(2)
    expect(pendingFailure).toHaveLength(2)
    const failedCall = pendingFailure.shift()
    if (failedCall === undefined) throw new Error('Expected pending failure call')
    failedCall.deferred.reject(new Error('window boom'))
    await vi.advanceTimersByTimeAsync(0)
    const failureResponse = await failurePromise
    expect(failureResponse.status).toBe('unavailable')
    if (failureResponse.status !== 'unavailable') throw new Error('Expected unavailable')
    const failedServer = failureResponse.servers[0]
    if (failedServer === undefined || failedServer.status !== 'unavailable') {
      throw new Error('Expected unavailable server')
    }
    expect(failedServer.reason).toBe('error')
    expect(failureWindowStarts).toBe(2)

    const pendingDeadline: PendingStatsCall[] = []
    let deadlineWindowStarts = 0
    const deadlineStats = vi.fn<StatsFn>((input) => {
      const currentInput: StatsInput = input ?? {}
      if (currentInput.timezone !== undefined) return Promise.resolve(whole)
      deadlineWindowStarts += 1
      const deferred = createDeferred<SessionStatsInfo>()
      pendingDeadline.push({ input: currentInput, deferred })
      return deferred.promise
    })
    const deadlineClient = makeClient({ stats: deadlineStats })
    const deadlineFixture = createFixture(deadlineClient)
    const deadlineService = new UsageService(deadlineFixture.registry, () => NOW)
    const deadlinePromise = deadlineService.getReport({ range: '7d', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID })
    await vi.advanceTimersByTimeAsync(0)
    expect(deadlineWindowStarts).toBe(2)
    await vi.advanceTimersByTimeAsync(20_000)
    const deadlineResponse = await deadlinePromise
    expect(deadlineResponse.status).toBe('unavailable')
    if (deadlineResponse.status !== 'unavailable') throw new Error('Expected unavailable')
    const deadlineServer = deadlineResponse.servers[0]
    if (deadlineServer === undefined || deadlineServer.status !== 'unavailable') {
      throw new Error('Expected unavailable server')
    }
    expect(deadlineServer.reason).toBe('timeout')
    expect(deadlineWindowStarts).toBe(2)
  })

  it('logs catalog failures and falls back to ids with cost-based pricing', async () => {
    const windows = buildUsageWindows('7d', UTC, NOW)
    const usage = modelUsage({
      model: { providerID: 'openai', id: 'gpt' },
      steps: 1,
      cost: 0.5,
      tokens: tokenInfo({ input: 100, output: 50, cacheRead: 200 }),
    })
    const whole = statsInfo({
      range: { from: windows.from, to: windows.to },
      sessions: 1,
      steps: 1,
      cost: 0.5,
      tokens: tokenInfo({ input: 100, output: 50, cacheRead: 200 }),
      activity: [{ date: formatLocalDate(UTC, NOW), steps: 1 }],
      models: [usage],
    })
    const windowMap = new Map<number, SessionStatsInfo>()
    windowMap.set(windowAt(windows, 6).start, whole)
    const modelList = vi.fn<ModelListFn>(async () => {
      throw new Error('catalog offline')
    })
    const providerList = vi.fn<ProviderListFn>(async () => ({ location: { directory: '/tmp/repo' }, data: [providerFixture()] }))
    const client = makeClient({
      modelList,
      providerList,
      stats: windowedStatsMock(whole, windowMap),
    })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => NOW)
    const report = available(await service.getReport({ range: '7d', timezone: UTC, serverId: LOCAL_OPENCODE_SERVER_ID }))
    expect(modelList).toHaveBeenCalled()
    expect(providerList).toHaveBeenCalled()
    expect(report.totals.steps).toBe(1)
    expect(report.totals.cost).toBeCloseTo(0.5)
    expect(report.totals.tokens.total).toBe(350)
    expect(report.totals.cacheSavings.usd).toBeNull()
    expect(report.totals.cacheSavings.multiplier).toBeNull()
    expect(report.totals.cacheSavings.unpricedShare).toBe(1)
    const provider = findProvider(report, 'openai')
    expect(provider.name).toBe('openai')
    expect(provider.priced).toBe(true)
    const model = findModel(provider, 'gpt')
    expect(model.name).toBe('gpt')
    expect(model.priced).toBe(true)
    expect(report.filterOptions).toEqual([
      { providerId: 'openai', name: 'openai', models: [{ modelId: 'gpt', name: 'gpt' }] },
    ])
    expect(report.providers).toHaveLength(1)
    const entries = readManagerLogEntries({ level: 'warn' }).entries
    expect(entries.some((entry) => entry.message.includes('catalog offline'))).toBe(true)
  })
})
