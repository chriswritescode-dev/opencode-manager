import { z } from 'zod'
import {
  ClientError,
  openCodeLocation,
  type ModelRef,
  type SessionStatsInfo,
  type SessionStatsModelUsage,
} from '@opencode-manager/shared/opencode'
import {
  LOCAL_OPENCODE_SERVER_ID,
  USAGE_ALL_SERVERS_ID,
  type SessionUsageBreakdownResponse,
  type SessionUsageResponse,
  type UsageBucket,
  type UsageFigures,
  type UsageFilterOption,
  type UsageRange,
  type UsageReport,
  type UsageReportResponse,
  type UsageServerResult,
} from '@opencode-manager/shared/schemas'
import { logger } from '../../utils/logger'
import { ServiceError } from '../../utils/service-error'
import type { OpenCodeClient } from '../opencode/client'
import { OpenCodeServerNotFoundError, type OpenCodeServerRegistry } from '../opencode-server-registry'
import {
  addUsageFigures,
  calculateCacheSavings,
  createUsageCatalog,
  emptyUsageFigures,
  matchesUsageFilter,
  remainderFigures,
  summarizeModels,
  sumUsageFigures,
  usageTokensFromInfo,
  type UsageCatalog,
  type UsageFilter,
  type UsageSource,
} from './aggregate'
import {
  loadSessionBreakdown,
  loadSessionTotals,
  type SessionFiguresEntry,
  type SessionUsageRuntime,
} from './session-usage'
import { buildUsageWindows, formatLocalDate, type UsageWindows } from './windows'

const INFO_TIMEOUT_MS = 5_000
const SERVER_DEADLINE_MS = 20_000
const STATS_TIMEOUT_MS = 15_000
const CATALOG_TIMEOUT_MS = 5_000
const MAX_CONCURRENT_STATS = 2
const CLOSED_WINDOW_TTL_MS = 5 * 60_000
const OPEN_WINDOW_TTL_MS = 15_000
const WHOLE_RANGE_TTL_MS = 15_000
const LOCAL_SERVER_NAME = 'The local OpenCode server'

const TransportTimeoutCauseSchema = z.object({ name: z.literal('TimeoutError') })
const UnexpectedStatusCauseSchema = z.object({ status: z.literal(404) })

export interface UsageReportRequest {
  range: UsageRange
  timezone: string
  serverId: string
  providers?: string[]
  models?: ModelRef[]
}

export interface SessionUsageRequest {
  serverId: string
  sessionId: string
}

interface UsageTarget {
  serverId: string
  name: string
  client: OpenCodeClient
}

interface AvailableServerData {
  serverId: string
  name: string
  stats: SessionStatsInfo
  windows: Array<SessionStatsInfo | null>
  catalog: UsageCatalog
}

type ServerCollection =
  | { ok: true; data: AvailableServerData }
  | { ok: false; result: UsageServerResult }

interface CacheEntry {
  expiresAt: number
  stats: Promise<SessionStatsInfo>
}

interface LimiterWaiter {
  grant: () => void
}

interface ClientState {
  activeCalls: number
  waiters: LimiterWaiter[]
  cache: Map<string, CacheEntry>
  sessionFigures: Map<string, SessionFiguresEntry>
}

const clientStates = new WeakMap<OpenCodeClient, ClientState>()

class UsageTimeoutError extends Error {
  constructor() {
    super('Usage request timed out')
    this.name = 'UsageTimeoutError'
  }
}

function failureMessage(cause: unknown): string {
  if (cause instanceof Error) return cause.message
  return String(cause)
}

function toError(cause: unknown): Error {
  if (cause instanceof Error) return cause
  return new Error(String(cause))
}

function describeServerFailure(cause: unknown, serverId: string, name: string): UsageServerResult {
  if (cause instanceof UsageTimeoutError) {
    return {
      serverId,
      name,
      status: 'unavailable',
      reason: 'timeout',
      message: `${name} took too long to answer.`,
    }
  }
  if (cause instanceof ClientError) {
    const nested = cause.cause
    if (cause.reason === 'Transport') {
      if (TransportTimeoutCauseSchema.safeParse(nested).success) {
        return {
          serverId,
          name,
          status: 'unavailable',
          reason: 'timeout',
          message: `${name} took too long to answer.`,
        }
      }
      return {
        serverId,
        name,
        status: 'unavailable',
        reason: 'unreachable',
        message: `${name} could not be reached.`,
      }
    }
    if (cause.reason === 'UnexpectedStatus' && UnexpectedStatusCauseSchema.safeParse(nested).success) {
      return {
        serverId,
        name,
        status: 'unavailable',
        reason: 'unsupported',
        message: `${name} does not provide usage statistics.`,
      }
    }
  }
  logger.warn(`Usage statistics failed for ${name}: ${failureMessage(cause)}`)
  return {
    serverId,
    name,
    status: 'unavailable',
    reason: 'error',
    message: `${name} returned an error.`,
  }
}

function stateForClient(client: OpenCodeClient): ClientState {
  const existing = clientStates.get(client)
  if (existing !== undefined) return existing
  const created: ClientState = { activeCalls: 0, waiters: [], cache: new Map(), sessionFigures: new Map() }
  clientStates.set(client, created)
  return created
}

function acquireSlot(state: ClientState, signal: AbortSignal): Promise<() => void> {
  if (signal.aborted) return Promise.reject(new UsageTimeoutError())
  const release = (): void => {
    const next = state.waiters.shift()
    if (next !== undefined) {
      next.grant()
      return
    }
    state.activeCalls -= 1
  }
  if (state.activeCalls < MAX_CONCURRENT_STATS) {
    state.activeCalls += 1
    return Promise.resolve(release)
  }
  return new Promise<() => void>((resolve, reject) => {
    const onAbort = (): void => {
      const index = state.waiters.indexOf(waiter)
      if (index >= 0) state.waiters.splice(index, 1)
      reject(new UsageTimeoutError())
    }
    const waiter: LimiterWaiter = {
      grant: () => {
        signal.removeEventListener('abort', onAbort)
        resolve(release)
      },
    }
    signal.addEventListener('abort', onAbort, { once: true })
    state.waiters.push(waiter)
  })
}

function raceWithTimeout<Value>(promise: Promise<Value>, timeoutMs: number): Promise<Value> {
  return new Promise<Value>((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new UsageTimeoutError())
    }, timeoutMs)
    promise.then(
      (value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      },
      (cause) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(cause)
      },
    )
  })
}

function raceWithTimeoutAndSignal<Value>(
  promise: Promise<Value>,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<Value> {
  return new Promise<Value>((resolve, reject) => {
    let done = false
    const timer = setTimeout(() => {
      if (done) return
      done = true
      cleanup()
      reject(new UsageTimeoutError())
    }, timeoutMs)
    function cleanup(): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', handleAbort)
    }
    function handleAbort(): void {
      if (done) return
      done = true
      cleanup()
      reject(new UsageTimeoutError())
    }
    promise.then(
      (value) => {
        if (done) return
        done = true
        cleanup()
        resolve(value)
      },
      (cause) => {
        if (done) return
        done = true
        cleanup()
        reject(cause)
      },
    )
    if (signal.aborted) {
      handleAbort()
      return
    }
    signal.addEventListener('abort', handleAbort, { once: true })
  })
}

export class UsageService {
  constructor(
    private readonly registry: Pick<OpenCodeServerRegistry, 'getClient' | 'get' | 'list'>,
    private readonly now: () => number = Date.now,
  ) {}

  async getReport(request: UsageReportRequest): Promise<UsageReportResponse> {
    const targets = this.resolveTargets(request.serverId)
    const reportNow = this.now()
    const windows = buildUsageWindows(request.range, request.timezone, reportNow)
    const collections = await Promise.all(
      targets.map((target) => this.collectServer(target, windows, request.timezone, reportNow)),
    )
    const servers: UsageServerResult[] = []
    const available: AvailableServerData[] = []
    for (const collection of collections) {
      if (collection.ok) {
        available.push(collection.data)
        servers.push({ serverId: collection.data.serverId, name: collection.data.name, status: 'available' })
      } else {
        servers.push(collection.result)
      }
    }
    if (available.length === 0) {
      return { status: 'unavailable', serverId: request.serverId, servers }
    }

    const filter: UsageFilter = { providers: request.providers ?? [], models: request.models ?? [] }
    const hasFilter = filter.providers.length > 0 || filter.models.length > 0
    const fullSources: UsageSource[] = []
    const filteredSources: UsageSource[] = []
    const serverFigures: UsageFigures[] = []
    const serverRemainders: Array<UsageFigures | null> = []
    for (const data of available) {
      fullSources.push({ usages: data.stats.models, catalog: data.catalog })
      let matching: SessionStatsModelUsage[] = data.stats.models
      if (hasFilter) {
        matching = []
        for (const usage of data.stats.models) {
          if (matchesUsageFilter(usage.model, filter)) matching.push(usage)
        }
      }
      filteredSources.push({ usages: matching, catalog: data.catalog })
      const figures: UsageFigures = {
        steps: data.stats.steps,
        cost: data.stats.cost,
        tokens: usageTokensFromInfo(data.stats.tokens),
      }
      serverFigures.push(figures)
      serverRemainders.push(remainderFigures(figures, data.stats.models))
    }

    const unfilteredSummary = summarizeModels(fullSources)
    const selectedSummary = hasFilter ? summarizeModels(filteredSources) : unfilteredSummary
    const cacheSavings = calculateCacheSavings(filteredSources)

    let totalsFigures = emptyUsageFigures()
    let sessions: number | null = null
    let subagents: number | null = null
    let other: UsageFigures | null = null
    if (hasFilter) {
      for (const source of filteredSources) {
        totalsFigures = addUsageFigures(totalsFigures, sumUsageFigures(source.usages))
      }
    } else {
      sessions = 0
      subagents = 0
      let otherTotal = emptyUsageFigures()
      let hasOther = false
      for (let index = 0; index < available.length; index++) {
        const data = available[index]
        const figures = serverFigures[index]
        if (data === undefined || figures === undefined) continue
        totalsFigures = addUsageFigures(totalsFigures, figures)
        sessions += data.stats.sessions
        subagents += data.stats.subagents
        const remainder = serverRemainders[index]
        if (remainder !== undefined && remainder !== null) {
          hasOther = true
          otherTotal = addUsageFigures(otherTotal, remainder)
        }
      }
      if (hasOther) other = otherTotal
    }

    const filterOptions: UsageFilterOption[] = []
    for (const provider of unfilteredSummary.providers) {
      filterOptions.push({
        providerId: provider.providerId,
        name: provider.name,
        models: provider.models.map((model) => ({ modelId: model.modelId, name: model.name })),
      })
    }

    const buckets: UsageBucket[] = []
    for (let index = 0; index < windows.windows.length; index++) {
      const window = windows.windows[index]
      if (window === undefined) continue
      let steps = 0
      let cost = 0
      let tokens = 0
      const providerMap = new Map<string, { providerId: string; cost: number; tokens: number }>()
      for (const data of available) {
        const stats = data.windows[index]
        if (stats === null || stats === undefined) continue
        let matching: SessionStatsModelUsage[] = stats.models
        if (hasFilter) {
          matching = []
          for (const usage of stats.models) {
            if (matchesUsageFilter(usage.model, filter)) matching.push(usage)
          }
          for (const usage of matching) {
            steps += usage.steps
            cost += usage.cost
            tokens += usageTokensFromInfo(usage.tokens).total
          }
        } else {
          steps += stats.steps
          cost += stats.cost
          tokens += usageTokensFromInfo(stats.tokens).total
        }
        for (const usage of matching) {
          const providerId = usage.model.providerID
          const usageTokens = usageTokensFromInfo(usage.tokens).total
          const existing = providerMap.get(providerId)
          if (existing !== undefined) {
            existing.cost += usage.cost
            existing.tokens += usageTokens
          } else {
            providerMap.set(providerId, { providerId, cost: usage.cost, tokens: usageTokens })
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
      buckets.push({ start: window.start, end: window.end, steps, cost, tokens, providers })
    }

    let activeBuckets = 0
    for (const bucket of buckets) {
      if (bucket.tokens > 0 || bucket.steps > 0) activeBuckets += 1
    }
    const tokensPerActiveBucket = activeBuckets === 0 ? null : totalsFigures.tokens.total / activeBuckets

    const report: UsageReport = {
      status: 'available',
      serverId: request.serverId,
      servers,
      range: request.range,
      timezone: request.timezone,
      bucketUnit: windows.unit,
      from: windows.from,
      to: windows.to,
      totals: {
        steps: totalsFigures.steps,
        cost: totalsFigures.cost,
        tokens: totalsFigures.tokens,
        sessions,
        subagents,
        activeBuckets,
        tokensPerActiveBucket,
        unpricedTokenShare: selectedSummary.unpricedTokenShare,
        cacheSavings,
      },
      buckets,
      providers: selectedSummary.providers,
      other,
      filterOptions,
    }
    return report
  }

  async getSessionUsage(request: SessionUsageRequest): Promise<SessionUsageResponse> {
    const target = this.resolveSessionTarget(request.serverId)
    return this.withSessionDeadline(
      target,
      (runtime) => loadSessionTotals(runtime, request.sessionId),
      (runtime) => ({
        status: 'unavailable',
        serverId: runtime.serverId,
        servers: [runtime.describeFailure(new UsageTimeoutError())],
      }),
    )
  }

  async getSessionUsageBreakdown(request: SessionUsageRequest): Promise<SessionUsageBreakdownResponse> {
    const target = this.resolveSessionTarget(request.serverId)
    return this.withSessionDeadline(
      target,
      (runtime) => loadSessionBreakdown(runtime, request.sessionId),
      (runtime) => ({
        status: 'unavailable',
        serverId: runtime.serverId,
        servers: [runtime.describeFailure(new UsageTimeoutError())],
      }),
    )
  }

  private async withSessionDeadline<Result>(
    target: UsageTarget,
    load: (runtime: SessionUsageRuntime) => Promise<Result>,
    unavailable: (runtime: SessionUsageRuntime) => Result,
  ): Promise<Result> {
    const controller = new AbortController()
    const runtime = this.sessionUsageRuntime(target, controller.signal)
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<Result>((resolve) => {
      timer = setTimeout(() => {
        controller.abort()
        resolve(unavailable(runtime))
      }, SERVER_DEADLINE_MS)
    })
    try {
      return await Promise.race([load(runtime), deadline])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  private resolveSessionTarget(serverId: string): UsageTarget {
    if (serverId === USAGE_ALL_SERVERS_ID) {
      throw new ServiceError('A session belongs to one server', 400)
    }
    const targets = this.resolveTargets(serverId)
    if (targets.length !== 1) {
      throw new ServiceError('A session belongs to one server', 400)
    }
    const target = targets[0]
    if (target === undefined) {
      throw new ServiceError('A session belongs to one server', 400)
    }
    return target
  }

  private sessionUsageRuntime(target: UsageTarget, signal: AbortSignal): SessionUsageRuntime {
    const state = stateForClient(target.client)
    return {
      client: target.client,
      serverId: target.serverId,
      signal,
      timeoutError: () => new UsageTimeoutError(),
      acquireSlot: () => acquireSlot(state, signal),
      loadCatalog: (directory) => this.loadCatalog(target.client, target.name, signal, directory),
      describeFailure: (cause) => describeServerFailure(cause, target.serverId, target.name),
      sessionFigures: state.sessionFigures,
    }
  }

  private resolveTargets(serverId: string): UsageTarget[] {
    if (serverId === USAGE_ALL_SERVERS_ID) {
      const targets: UsageTarget[] = [
        {
          serverId: LOCAL_OPENCODE_SERVER_ID,
          name: LOCAL_SERVER_NAME,
          client: this.registry.getClient(LOCAL_OPENCODE_SERVER_ID),
        },
      ]
      const linked = this.registry.list().filter((server) => server.enabled && server.id !== LOCAL_OPENCODE_SERVER_ID)
      linked.sort((left, right) => {
        if (left.name < right.name) return -1
        if (left.name > right.name) return 1
        if (left.id < right.id) return -1
        if (left.id > right.id) return 1
        return 0
      })
      for (const server of linked) {
        targets.push({
          serverId: server.id,
          name: server.name.length > 0 ? server.name : server.id,
          client: this.registry.getClient(server.id),
        })
      }
      return targets
    }
    const client = this.registry.getClient(serverId)
    if (serverId === LOCAL_OPENCODE_SERVER_ID) {
      return [{ serverId, name: LOCAL_SERVER_NAME, client }]
    }
    const server = this.registry.get(serverId)
    if (server === null || !server.enabled) {
      throw new OpenCodeServerNotFoundError(serverId, server === null ? 'unknown' : 'disabled')
    }
    return [{ serverId, name: server.name.length > 0 ? server.name : serverId, client }]
  }

  private collectServer(
    target: UsageTarget,
    windows: UsageWindows,
    timezone: string,
    reportNow: number,
  ): Promise<ServerCollection> {
    const cancel = new AbortController()
    const timeoutResult: UsageServerResult = {
      serverId: target.serverId,
      name: target.name,
      status: 'unavailable',
      reason: 'timeout',
      message: `${target.name} took too long to answer.`,
    }
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined
    let failure: Error | undefined
    const recordFailure = (cause: unknown): void => {
      if (failure === undefined) failure = toError(cause)
    }
    const deadline = new Promise<ServerCollection>((resolve) => {
      deadlineTimer = setTimeout(() => {
        cancel.abort()
        resolve({ ok: false, result: timeoutResult })
      }, SERVER_DEADLINE_MS)
    })
    const work = this.runServerCollection(target, windows, timezone, reportNow, cancel, recordFailure).catch(
      (cause): ServerCollection => {
        cancel.abort()
        const resolved = failure ?? cause
        return { ok: false, result: describeServerFailure(resolved, target.serverId, target.name) }
      },
    )
    return Promise.race([work, deadline]).finally(() => {
      if (deadlineTimer !== undefined) clearTimeout(deadlineTimer)
    })
  }

  private async runServerCollection(
    target: UsageTarget,
    windows: UsageWindows,
    timezone: string,
    reportNow: number,
    cancel: AbortController,
    recordFailure: (cause: unknown) => void,
  ): Promise<ServerCollection> {
    const signal = cancel.signal
    await raceWithTimeout(
      target.client.api.server.info({ signal: AbortSignal.timeout(INFO_TIMEOUT_MS) }),
      INFO_TIMEOUT_MS,
    )
    if (signal.aborted) throw new UsageTimeoutError()
    const catalogPromise = this.loadCatalog(target.client, target.name, signal)
    const whole = await this.fetchClientStats(
      target.client,
      `${windows.from}-${windows.to}-${timezone}`,
      WHOLE_RANGE_TTL_MS,
      cancel,
      recordFailure,
      () =>
        target.client.api.experimental.session.stats(
          { from: windows.from, to: windows.to, timezone, tools: 'none' },
          { signal: AbortSignal.timeout(STATS_TIMEOUT_MS) },
        ),
    )
    if (signal.aborted) throw new UsageTimeoutError()

    const activityDates = new Set<string>()
    for (const day of whole.activity) activityDates.add(day.date)
    const activeIndexes: number[] = []
    const skippedIndexes: number[] = []
    for (let index = 0; index < windows.windows.length; index++) {
      const window = windows.windows[index]
      if (window === undefined) continue
      const startDate = formatLocalDate(timezone, window.start)
      const endDate = formatLocalDate(timezone, window.end - 1)
      if (activityDates.has(startDate) || activityDates.has(endDate)) {
        activeIndexes.push(index)
      } else {
        skippedIndexes.push(index)
      }
    }

    const perWindow: Array<SessionStatsInfo | null> = new Array<SessionStatsInfo | null>(windows.windows.length).fill(null)
    const fetchIndexes = async (indexes: number[]): Promise<void> => {
      if (indexes.length === 0) return
      const tasks = indexes.map((index) =>
        this.fetchWindow(target.client, windows, index, reportNow, cancel, recordFailure, perWindow),
      )
      await Promise.all(tasks)
    }

    await fetchIndexes(activeIndexes)
    if (signal.aborted) throw new UsageTimeoutError()
    let requestedTotal = 0
    for (const index of activeIndexes) {
      const stats = perWindow[index]
      if (stats !== null && stats !== undefined) requestedTotal += usageTokensFromInfo(stats.tokens).total
    }
    const wholeTotal = usageTokensFromInfo(whole.tokens).total
    if (wholeTotal > requestedTotal) {
      await fetchIndexes(skippedIndexes)
      if (signal.aborted) throw new UsageTimeoutError()
    }
    const catalog = await catalogPromise
    if (signal.aborted) throw new UsageTimeoutError()
    return {
      ok: true,
      data: {
        serverId: target.serverId,
        name: target.name,
        stats: whole,
        windows: perWindow,
        catalog,
      },
    }
  }

  private async fetchWindow(
    client: OpenCodeClient,
    windows: UsageWindows,
    index: number,
    reportNow: number,
    cancel: AbortController,
    recordFailure: (cause: unknown) => void,
    perWindow: Array<SessionStatsInfo | null>,
  ): Promise<void> {
    const window = windows.windows[index]
    if (window === undefined) return
    if (cancel.signal.aborted) throw new UsageTimeoutError()
    const ttl = window.end < reportNow ? CLOSED_WINDOW_TTL_MS : OPEN_WINDOW_TTL_MS
    const stats = await this.fetchClientStats(
      client,
      `${window.start}-${window.end}`,
      ttl,
      cancel,
      recordFailure,
      () =>
        client.api.experimental.session.stats(
          { from: window.start, to: window.end, tools: 'none' },
          { signal: AbortSignal.timeout(STATS_TIMEOUT_MS) },
        ),
    )
    perWindow[index] = stats
  }

  private async loadCatalog(
    client: OpenCodeClient,
    name: string,
    signal: AbortSignal,
    directory?: string,
  ): Promise<UsageCatalog> {
    const location = openCodeLocation(directory)
    const request = Promise.all([
      client.api.model.list(location, { signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS) }),
      client.api.provider.list(location, { signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS) }),
    ])
    try {
      const [models, providers] = await raceWithTimeoutAndSignal(request, CATALOG_TIMEOUT_MS, signal)
      return createUsageCatalog(models.data, providers.data)
    } catch (cause) {
      if (!signal.aborted) {
        logger.warn(`Failed to load usage catalog for ${name}: ${failureMessage(cause)}`)
      }
      return createUsageCatalog([], [])
    }
  }

  private async fetchClientStats(
    client: OpenCodeClient,
    key: string,
    ttlMs: number,
    cancel: AbortController,
    recordFailure: (cause: unknown) => void,
    request: () => Promise<SessionStatsInfo>,
  ): Promise<SessionStatsInfo> {
    const state = stateForClient(client)
    const signal = cancel.signal
    const release = await acquireSlot(state, signal)
    if (signal.aborted) {
      release()
      throw new UsageTimeoutError()
    }
    const currentNow = this.now()
    const cached = state.cache.get(key)
    if (cached !== undefined) {
      if (cached.expiresAt > currentNow) {
        release()
        return cached.stats.then(
          (value) => value,
          (cause) => {
            recordFailure(cause)
            cancel.abort()
            throw cause
          },
        )
      }
      state.cache.delete(key)
    }
    for (const [entryKey, entry] of state.cache) {
      if (entry.expiresAt <= currentNow) state.cache.delete(entryKey)
    }

    let upstream: Promise<SessionStatsInfo>
    try {
      upstream = request()
    } catch (cause) {
      release()
      throw cause
    }
    let resolveStats: (value: SessionStatsInfo) => void = () => undefined
    let rejectStats: (cause: Error) => void = () => undefined
    const stats = new Promise<SessionStatsInfo>((resolve, reject) => {
      resolveStats = resolve
      rejectStats = reject
    })
    const entry: CacheEntry = { expiresAt: currentNow + ttlMs, stats }
    state.cache.set(key, entry)
    stats.catch(() => undefined)
    upstream.then(
      (value) => {
        resolveStats(value)
        release()
      },
      (cause) => {
        recordFailure(cause)
        cancel.abort()
        if (state.cache.get(key) === entry) state.cache.delete(key)
        rejectStats(toError(cause))
        queueMicrotask(() => {
          release()
        })
      },
    )
    return stats.then(
      (value) => value,
      (cause) => {
        recordFailure(cause)
        cancel.abort()
        throw cause
      },
    )
  }
}
