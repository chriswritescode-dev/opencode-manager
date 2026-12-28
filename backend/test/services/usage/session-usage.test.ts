import { describe, expect, it, vi } from 'vitest'
import {
  ClientError,
  type ModelInfo,
  type ProviderInfo,
  type SessionInfo,
  type SessionMessageAssistant,
  type TokenUsageInfo,
} from '@opencode-manager/shared/opencode'
import {
  LOCAL_OPENCODE_SERVER_ID,
  type SessionUsageBreakdown,
  type SessionUsageBreakdownResponse,
  type SessionUsageResponse,
} from '@opencode-manager/shared/schemas'
import {
  createStubOpenCodeClient,
  modelInfo,
  sessionInfo,
  type OpenCodeApiOverrides,
} from '../../helpers/stub-opencode-client'
import { createTestDatabase, seedOpenCodeServer } from '../../helpers/test-database'
import type { OpenCodeClient } from '../../../src/services/opencode/client'
import { OpenCodeServerNotFoundError, OpenCodeServerRegistry } from '../../../src/services/opencode-server-registry'
import { UsageService } from '../../../src/services/usage/service'

const LOCAL_NAME = 'The local OpenCode server'
const DIRECTORY = '/tmp/repo'

type SessionOverrides = NonNullable<OpenCodeApiOverrides['session']>
type SessionGetFn = NonNullable<SessionOverrides['get']>
type SessionListFn = NonNullable<SessionOverrides['list']>
type MessageOverrides = NonNullable<OpenCodeApiOverrides['message']>
type MessageListFn = NonNullable<MessageOverrides['list']>
type ModelOverrides = NonNullable<OpenCodeApiOverrides['model']>
type ModelListFn = NonNullable<ModelOverrides['list']>
type ProviderOverrides = NonNullable<OpenCodeApiOverrides['provider']>
type ProviderListFn = NonNullable<ProviderOverrides['list']>

interface StubClientOptions {
  models?: ModelInfo[]
  providers?: ProviderInfo[]
  modelList?: ModelListFn
  providerList?: ProviderListFn
  sessionGet?: SessionGetFn
  sessionList?: SessionListFn
  messageList?: MessageListFn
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

function sessionRecord(id: string, overrides: Partial<SessionInfo> = {}): SessionInfo {
  return sessionInfo({
    id,
    location: { directory: DIRECTORY },
    ...overrides,
  })
}

function assistantMessage(overrides: Partial<SessionMessageAssistant> = {}): SessionMessageAssistant {
  return {
    id: 'msg_stub',
    time: { created: 1000 },
    type: 'assistant',
    agent: 'build',
    model: { id: 'gpt', providerID: 'openai' },
    content: [],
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
  const modelList =
    options.modelList ??
    vi.fn<ModelListFn>(async () => ({ location: { directory: DIRECTORY }, data: options.models ?? [] }))
  const providerList =
    options.providerList ??
    vi.fn<ProviderListFn>(async () => ({ location: { directory: DIRECTORY }, data: options.providers ?? [] }))
  const sessionGet =
    options.sessionGet ??
    vi.fn<SessionGetFn>(async (input) => sessionRecord(input.sessionID))
  const sessionList =
    options.sessionList ??
    vi.fn<SessionListFn>(async () => ({ data: [], cursor: { next: null } }))
  const messageList =
    options.messageList ??
    vi.fn<MessageListFn>(async () => ({ data: [], cursor: { next: null } }))
  return createStubOpenCodeClient({
    api: {
      model: { list: modelList },
      provider: { list: providerList },
      session: { get: sessionGet, list: sessionList },
      message: { list: messageList },
    },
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

function availableUsage(response: SessionUsageResponse) {
  if (response.status !== 'available') throw new Error(`Expected available usage, got ${response.status}`)
  return response
}

function availableBreakdown(response: SessionUsageBreakdownResponse): SessionUsageBreakdown {
  if (response.status !== 'available') throw new Error(`Expected available breakdown, got ${response.status}`)
  return response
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

async function flushTasks(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
}

function messageCallsFor(messageList: ReturnType<typeof vi.fn<MessageListFn>>, sessionId: string): number {
  let count = 0
  for (const call of messageList.mock.calls) {
    if (call[0]?.sessionID === sessionId) count += 1
  }
  return count
}

function timeoutResponse() {
  return {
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
  }
}

function abortRejection(): ClientError {
  return new ClientError('Transport', {
    cause: Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }),
  })
}

describe('session usage service', () => {
  it('sums root and descendants to depth three, paging session lists with cursor', async () => {
    const root = sessionRecord('root', { cost: 1, tokens: tokenInfo({ input: 10 }), time: { created: 0, updated: 1 } })
    const a = sessionRecord('a', { cost: 2, tokens: tokenInfo({ input: 20 }), time: { created: 0, updated: 2 } })
    const b = sessionRecord('b', { cost: 3, tokens: tokenInfo({ input: 30 }), time: { created: 0, updated: 3 } })
    const c = sessionRecord('c', { cost: 4, tokens: tokenInfo({ input: 40 }), time: { created: 0, updated: 4 } })
    const d = sessionRecord('d', { cost: 5, tokens: tokenInfo({ input: 50 }), time: { created: 0, updated: 5 } })
    const e = sessionRecord('e', { cost: 100, tokens: tokenInfo({ input: 1000 }), time: { created: 0, updated: 6 } })

    const sessionGet = vi.fn<SessionGetFn>(async () => root)
    const sessionList = vi.fn<SessionListFn>(async (input) => {
      if (input?.parentID === 'root') {
        if (input.cursor === 'page2') return { data: [b], cursor: { next: null } }
        return { data: [a], cursor: { next: 'page2' } }
      }
      if (input?.parentID === 'a') return { data: [c], cursor: { next: null } }
      if (input?.parentID === 'c') return { data: [d], cursor: { next: null } }
      if (input?.parentID === 'd') return { data: [e], cursor: { next: null } }
      return { data: [], cursor: { next: null } }
    })
    const messageList = vi.fn<MessageListFn>(async () => ({ data: [], cursor: { next: null } }))
    const modelList = vi.fn<ModelListFn>(async () => ({ location: { directory: DIRECTORY }, data: [] }))
    const providerList = vi.fn<ProviderListFn>(async () => ({ location: { directory: DIRECTORY }, data: [] }))
    const client = makeClient({ sessionGet, sessionList, messageList, modelList, providerList })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => 0)

    const result = availableUsage(await service.getSessionUsage({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 'root' }))

    expect(result).toEqual({
      status: 'available',
      serverId: LOCAL_OPENCODE_SERVER_ID,
      sessionId: 'root',
      subagents: 4,
      cost: 15,
      tokens: { input: 150, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 150 },
    })
    expect(sessionGet).toHaveBeenCalledWith({ sessionID: 'root' }, { signal: expect.any(AbortSignal) })
    expect(messageList).not.toHaveBeenCalled()
    expect(modelList).not.toHaveBeenCalled()
    expect(providerList).not.toHaveBeenCalled()

    const rootCalls = sessionList.mock.calls.filter((call) => call[0]?.parentID === 'root')
    expect(rootCalls).toHaveLength(2)
    expect(rootCalls[0]?.[0]).toEqual({ parentID: 'root', limit: 100 })
    expect(rootCalls[1]?.[0]).toEqual({ parentID: 'root', limit: 100, cursor: 'page2' })
    expect(sessionList.mock.calls.some((call) => call[0]?.parentID === 'd')).toBe(false)
  })

  it('builds a breakdown with model, provider, cache savings and tokens per second', async () => {
    const root = sessionRecord('root', {
      cost: 1.5,
      tokens: tokenInfo({ input: 350, output: 70, reasoning: 30, cacheRead: 3500, cacheWrite: 15 }),
      time: { created: 0, updated: 10 },
    })
    const messages: SessionMessageAssistant[] = [
      assistantMessage({
        id: 'm1',
        model: { providerID: 'openai', id: 'gpt' },
        cost: 0.5,
        tokens: tokenInfo({ input: 100, output: 20, reasoning: 10, cacheRead: 1000, cacheWrite: 5 }),
        time: { created: 1000, streamed: 3000 },
      }),
      assistantMessage({
        id: 'm2',
        model: { providerID: 'openai', id: 'gpt' },
        cost: 0.25,
        tokens: tokenInfo({ input: 50, output: 10, reasoning: 0, cacheRead: 500, cacheWrite: 0 }),
        time: { created: 4000, streamed: 5000 },
      }),
      assistantMessage({
        id: 'm3',
        model: { providerID: 'anthropic', id: 'claude' },
        cost: 0.75,
        tokens: tokenInfo({ input: 200, output: 40, reasoning: 20, cacheRead: 2000, cacheWrite: 10 }),
        time: { created: 6000 },
      }),
    ]
    const sessionGet = vi.fn<SessionGetFn>(async () => root)
    const sessionList = vi.fn<SessionListFn>(async () => ({ data: [], cursor: { next: null } }))
    const messageList = vi.fn<MessageListFn>(async () => ({ data: messages, cursor: { next: null } }))
    const models = [
      pricedModel('openai', 'gpt', 'GPT Test', 10, 20, 2),
      pricedModel('anthropic', 'claude', 'Claude Test', 8, 16, 1),
    ]
    const providers = [
      providerFixture({ id: 'openai', name: 'OpenAI Test' }),
      providerFixture({ id: 'anthropic', name: 'Anthropic Test' }),
    ]
    const modelList = vi.fn<ModelListFn>(async () => ({ location: { directory: DIRECTORY }, data: models }))
    const providerList = vi.fn<ProviderListFn>(async () => ({ location: { directory: DIRECTORY }, data: providers }))
    const client = makeClient({ sessionGet, sessionList, messageList, modelList, providerList })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => 0)

    const result = availableBreakdown(
      await service.getSessionUsageBreakdown({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 'root' }),
    )

    expect(result.status).toBe('available')
    expect(result.serverId).toBe(LOCAL_OPENCODE_SERVER_ID)
    expect(result.sessionId).toBe('root')
    expect(result.steps).toBe(3)
    expect(result.truncated).toBe(false)
    expect(result.other).toBeNull()
    expect(result.unpricedTokenShare).toBe(0)
    expect(result.cacheSavings.unpricedShare).toBe(0)
    expect(result.cacheSavings.usd).toBeCloseTo(0.026)
    expect(result.cacheSavings.multiplier).toBeCloseTo(6.2)
    expect(result.tokensPerSecond).toBeCloseTo((40 * 1000) / 3000)

    const openai = result.providers.find((provider) => provider.providerId === 'openai')
    if (openai === undefined) throw new Error('Missing openai provider')
    expect(openai.name).toBe('OpenAI Test')
    expect(openai.priced).toBe(true)
    expect(openai.steps).toBe(2)
    expect(openai.cost).toBeCloseTo(0.75)
    expect(openai.tokens).toEqual({ input: 150, output: 30, reasoning: 10, cacheRead: 1500, cacheWrite: 5, total: 1695 })
    const gpt = openai.models.find((model) => model.modelId === 'gpt')
    if (gpt === undefined) throw new Error('Missing gpt model')
    expect(gpt.name).toBe('GPT Test')
    expect(gpt.priced).toBe(true)
    expect(gpt.steps).toBe(2)
    expect(gpt.cost).toBeCloseTo(0.75)
    expect(gpt.tokens).toEqual({ input: 150, output: 30, reasoning: 10, cacheRead: 1500, cacheWrite: 5, total: 1695 })

    const anthropic = result.providers.find((provider) => provider.providerId === 'anthropic')
    if (anthropic === undefined) throw new Error('Missing anthropic provider')
    expect(anthropic.name).toBe('Anthropic Test')
    expect(anthropic.steps).toBe(1)
    expect(anthropic.cost).toBeCloseTo(0.75)
    expect(anthropic.tokens).toEqual({ input: 200, output: 40, reasoning: 20, cacheRead: 2000, cacheWrite: 10, total: 2270 })
    const claude = anthropic.models.find((model) => model.modelId === 'claude')
    if (claude === undefined) throw new Error('Missing claude model')
    expect(claude.name).toBe('Claude Test')
    expect(claude.priced).toBe(true)
    expect(claude.steps).toBe(1)
    expect(claude.cost).toBeCloseTo(0.75)

    expect(messageList.mock.calls[0]?.[0]).toEqual({
      sessionID: 'root',
      type: 'assistant',
      limit: 200,
      order: 'desc',
    })
    expect(modelList.mock.calls[0]?.[0]).toEqual({ location: { directory: DIRECTORY } })
    expect(providerList.mock.calls[0]?.[0]).toEqual({ location: { directory: DIRECTORY } })
  })

  it('pages messages without order on later pages and stops on a short page even with a cursor', async () => {
    const root = sessionRecord('root', { time: { created: 0, updated: 1 } })
    const firstPage = Array.from({ length: 200 }, (_, index) =>
      assistantMessage({ id: `m${index}`, time: { created: index } }),
    )
    const secondPage = [assistantMessage({ id: 'm200', time: { created: 200 } })]
    const messageList = vi.fn<MessageListFn>(async (input) => {
      if (input.cursor === undefined) return { data: firstPage, cursor: { next: 'page2' } }
      return { data: secondPage, cursor: { next: 'page3' } }
    })
    const sessionGet = vi.fn<SessionGetFn>(async () => root)
    const sessionList = vi.fn<SessionListFn>(async () => ({ data: [], cursor: { next: null } }))
    const client = makeClient({ sessionGet, sessionList, messageList })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => 0)

    const result = availableBreakdown(
      await service.getSessionUsageBreakdown({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 'root' }),
    )

    expect(result.steps).toBe(201)
    expect(result.truncated).toBe(false)
    expect(messageList).toHaveBeenCalledTimes(2)
    expect(messageList.mock.calls[0]?.[0]).toEqual({
      sessionID: 'root',
      type: 'assistant',
      limit: 200,
      order: 'desc',
    })
    const secondInput = messageList.mock.calls[1]?.[0]
    expect(secondInput).toEqual({
      sessionID: 'root',
      type: 'assistant',
      limit: 200,
      cursor: 'page2',
    })
    expect(secondInput).not.toHaveProperty('order')
  })

  it('caches unchanged sessions and rereads only sessions with a changed fingerprint', async () => {
    const root = sessionRecord('root', { time: { created: 0, updated: 1 }, tokens: tokenInfo({ input: 1 }) })
    const first = sessionRecord('first', { time: { created: 0, updated: 2 } })
    const second = sessionRecord('second', { time: { created: 0, updated: 3 } })
    const sessionGet = vi.fn<SessionGetFn>(async () => root)
    const sessionList = vi.fn<SessionListFn>(async () => ({ data: [first, second], cursor: { next: null } }))
    const messageList = vi.fn<MessageListFn>(async (input) => ({
      data: [assistantMessage({ id: `${input.sessionID}_m` })],
      cursor: { next: null },
    }))
    const client = makeClient({ sessionGet, sessionList, messageList })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => 0)
    const request = { serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 'root' }

    availableBreakdown(await service.getSessionUsageBreakdown(request))
    expect(messageCallsFor(messageList, 'root')).toBe(1)
    expect(messageCallsFor(messageList, 'first')).toBe(1)
    expect(messageCallsFor(messageList, 'second')).toBe(1)

    availableBreakdown(await service.getSessionUsageBreakdown(request))
    expect(messageCallsFor(messageList, 'root')).toBe(1)
    expect(messageCallsFor(messageList, 'first')).toBe(1)
    expect(messageCallsFor(messageList, 'second')).toBe(1)

    first.time.updated += 1
    availableBreakdown(await service.getSessionUsageBreakdown(request))
    expect(messageCallsFor(messageList, 'root')).toBe(1)
    expect(messageCallsFor(messageList, 'first')).toBe(2)
    expect(messageCallsFor(messageList, 'second')).toBe(1)

    second.cost += 2
    availableBreakdown(await service.getSessionUsageBreakdown(request))
    expect(messageCallsFor(messageList, 'root')).toBe(1)
    expect(messageCallsFor(messageList, 'first')).toBe(2)
    expect(messageCallsFor(messageList, 'second')).toBe(2)

    root.tokens.input += 3
    availableBreakdown(await service.getSessionUsageBreakdown(request))
    expect(messageCallsFor(messageList, 'root')).toBe(2)
    expect(messageCallsFor(messageList, 'first')).toBe(2)
    expect(messageCallsFor(messageList, 'second')).toBe(2)
  })

  it('does not keep a session whose message page fails and rereads it next request', async () => {
    const root = sessionRecord('root', { time: { created: 0, updated: 1 } })
    const firstPage = Array.from({ length: 200 }, (_, index) =>
      assistantMessage({ id: `m${index}`, time: { created: index } }),
    )
    let failSecondPage = true
    let firstPageCalls = 0
    let secondPageCalls = 0
    const messageList = vi.fn<MessageListFn>(async (input) => {
      if (input.cursor === undefined) {
        firstPageCalls += 1
        return { data: firstPage, cursor: { next: 'page2' } }
      }
      secondPageCalls += 1
      if (failSecondPage) throw new Error('page failed')
      return { data: [assistantMessage({ id: 'm200', time: { created: 200 } })], cursor: { next: null } }
    })
    const sessionGet = vi.fn<SessionGetFn>(async () => root)
    const sessionList = vi.fn<SessionListFn>(async () => ({ data: [], cursor: { next: null } }))
    const client = makeClient({ sessionGet, sessionList, messageList })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => 0)
    const request = { serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 'root' }

    const failed = await service.getSessionUsageBreakdown(request)
    expect(failed.status).toBe('unavailable')

    failSecondPage = false
    const retried = availableBreakdown(await service.getSessionUsageBreakdown(request))
    expect(retried.steps).toBe(201)
    expect(firstPageCalls).toBe(2)
    expect(secondPageCalls).toBe(2)
  })

  it('evicts the least recently used session after keeping 500 sessions', async () => {
    const sessionGet = vi.fn<SessionGetFn>(async (input) =>
      sessionRecord(input.sessionID, { time: { created: 0, updated: 1 } }),
    )
    const sessionList = vi.fn<SessionListFn>(async () => ({ data: [], cursor: { next: null } }))
    const messageList = vi.fn<MessageListFn>(async (input) => ({
      data: [assistantMessage({ id: `${input.sessionID}_m` })],
      cursor: { next: null },
    }))
    const client = makeClient({ sessionGet, sessionList, messageList })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => 0)

    for (let index = 1; index <= 501; index += 1) {
      availableBreakdown(
        await service.getSessionUsageBreakdown({
          serverId: LOCAL_OPENCODE_SERVER_ID,
          sessionId: `s${index}`,
        }),
      )
    }
    expect(messageCallsFor(messageList, 's1')).toBe(1)
    expect(messageCallsFor(messageList, 's501')).toBe(1)

    availableBreakdown(
      await service.getSessionUsageBreakdown({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 's1' }),
    )
    expect(messageCallsFor(messageList, 's1')).toBe(2)

    availableBreakdown(
      await service.getSessionUsageBreakdown({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 's501' }),
    )
    expect(messageCallsFor(messageList, 's501')).toBe(1)
  })

  it('bounds concurrent session and message calls to two in flight', async () => {
    let active = 0
    let maxActive = 0
    const pending: Array<() => void> = []
    const track = <Value>(produce: () => Value): Promise<Value> => {
      active += 1
      if (active > maxActive) maxActive = active
      const deferred = createDeferred<Value>()
      pending.push(() => deferred.resolve(produce()))
      return deferred.promise.finally(() => {
        active -= 1
      })
    }
    const sessionGet = vi.fn<SessionGetFn>((input) =>
      track(() => sessionRecord(input.sessionID, { time: { created: 0, updated: 1 } })),
    )
    const sessionList = vi.fn<SessionListFn>(() => track(() => ({ data: [], cursor: { next: null } })))
    const messageList = vi.fn<MessageListFn>((input) =>
      track(() => ({ data: [assistantMessage({ id: `${input.sessionID}_m` })], cursor: { next: null } })),
    )
    const client = makeClient({ sessionGet, sessionList, messageList })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => 0)
    const sessionIds = ['r1', 'r2', 'r3', 'r4']
    let done = 0
    const tracked = sessionIds.map((sessionId) =>
      service
        .getSessionUsageBreakdown({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId })
        .then((response) => {
          done += 1
          return response
        }),
    )
    await flushTasks()
    expect(active).toBe(2)
    expect(maxActive).toBe(2)

    let guard = 0
    while (done < sessionIds.length && guard < 200) {
      guard += 1
      const batch = pending.splice(0)
      for (const resolve of batch) resolve()
      await flushTasks()
      expect(maxActive).toBeLessThanOrEqual(2)
    }
    expect(guard).toBeLessThan(200)
    const responses = await Promise.all(tracked)
    expect(maxActive).toBe(2)
    for (const response of responses) {
      expect(response.status).toBe('available')
    }
  })

  it('skips assistant messages created before a forked session start', async () => {
    const root = sessionRecord('root', {
      time: { created: 1000, updated: 2000 },
      fork: { sessionID: 'origin', boundary: { type: 'before', messageID: 'm1' } },
    })
    const messages = [
      assistantMessage({ id: 'before', time: { created: 999 } }),
      assistantMessage({ id: 'at', time: { created: 1000 } }),
      assistantMessage({ id: 'after', time: { created: 1500 } }),
    ]
    const sessionGet = vi.fn<SessionGetFn>(async () => root)
    const sessionList = vi.fn<SessionListFn>(async () => ({ data: [], cursor: { next: null } }))
    const messageList = vi.fn<MessageListFn>(async () => ({ data: messages, cursor: { next: null } }))
    const client = makeClient({ sessionGet, sessionList, messageList })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => 0)

    const result = availableBreakdown(
      await service.getSessionUsageBreakdown({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 'root' }),
    )

    expect(result.steps).toBe(2)
    const provider = result.providers[0]
    if (provider === undefined) throw new Error('Missing provider')
    expect(provider.steps).toBe(2)
  })

  it('truncates above 5000 steps and keeps totals exact from session records', async () => {
    const root = sessionRecord('root', {
      cost: 12.5,
      tokens: tokenInfo({ input: 1000, output: 500, reasoning: 250, cacheRead: 4000, cacheWrite: 100 }),
      time: { created: 0, updated: 1 },
    })
    const totalMessages = 5100
    const messageList = vi.fn<MessageListFn>(async (input) => {
      const pageIndex = input.cursor === undefined ? 0 : Number(input.cursor)
      const start = pageIndex * 200
      const end = Math.min(start + 200, totalMessages)
      const data: SessionMessageAssistant[] = []
      for (let index = start; index < end; index += 1) {
        data.push(assistantMessage({ id: `m${index}`, time: { created: index } }))
      }
      const next = end < totalMessages ? String(pageIndex + 1) : null
      return { data, cursor: { next } }
    })
    const sessionGet = vi.fn<SessionGetFn>(async () => root)
    const sessionList = vi.fn<SessionListFn>(async () => ({ data: [], cursor: { next: null } }))
    const client = makeClient({ sessionGet, sessionList, messageList })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => 0)

    const breakdown = availableBreakdown(
      await service.getSessionUsageBreakdown({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 'root' }),
    )
    expect(breakdown.truncated).toBe(true)
    expect(breakdown.other).toBeNull()
    expect(breakdown.steps).toBeGreaterThan(0)
    expect(breakdown.steps).toBeLessThanOrEqual(5000)

    const callsAfterBreakdown = messageList.mock.calls.length
    const totals = availableUsage(
      await service.getSessionUsage({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 'root' }),
    )
    expect(messageList.mock.calls.length).toBe(callsAfterBreakdown)
    expect(totals.cost).toBe(12.5)
    expect(totals.tokens).toEqual({
      input: 1000,
      output: 500,
      reasoning: 250,
      cacheRead: 4000,
      cacheWrite: 100,
      total: 5850,
    })
    expect(totals.subagents).toBe(0)
  })

  it('rejects unknown sessions with the tagged not-found error', async () => {
    const notFound = Object.assign(new Error('Session not found: ses_missing'), { _tag: 'SessionNotFoundError' })
    const sessionGet = vi.fn<SessionGetFn>(async () => {
      throw notFound
    })
    const client = makeClient({ sessionGet })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => 0)

    await expect(
      service.getSessionUsage({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 'ses_missing' }),
    ).rejects.toBe(notFound)
    await expect(
      service.getSessionUsageBreakdown({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 'ses_missing' }),
    ).rejects.toBe(notFound)
  })

  it('returns unavailable with unreachable details when the server cannot be reached', async () => {
    const sessionGet = vi.fn<SessionGetFn>(async () => {
      throw new ClientError('Transport', {
        cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
      })
    })
    const client = makeClient({ sessionGet })
    const { registry } = createFixture(client)
    const service = new UsageService(registry, () => 0)
    const expected = {
      status: 'unavailable',
      serverId: LOCAL_OPENCODE_SERVER_ID,
      servers: [
        {
          serverId: LOCAL_OPENCODE_SERVER_ID,
          name: LOCAL_NAME,
          status: 'unavailable',
          reason: 'unreachable',
          message: `${LOCAL_NAME} could not be reached.`,
        },
      ],
    }

    expect(await service.getSessionUsage({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 'root' })).toEqual(expected)
    expect(
      await service.getSessionUsageBreakdown({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 'root' }),
    ).toEqual(expected)
  })

  it('times out a hanging session get at the server deadline', async () => {
    vi.useFakeTimers()
    try {
      const sessionGet = vi.fn<SessionGetFn>(() => new Promise<SessionInfo>(() => undefined))
      const client = makeClient({ sessionGet })
      const { registry } = createFixture(client)
      const service = new UsageService(registry, () => 0)
      let settled = false
      const request = service
        .getSessionUsage({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 'hanging' })
        .then((response) => {
          settled = true
          return response
        })
      await vi.advanceTimersByTimeAsync(0)
      expect(sessionGet).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(19_999)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(await request).toEqual(timeoutResponse())
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports aborted hanging calls as timeout and frees limiter slots', async () => {
    vi.useFakeTimers()
    try {
      const sessionGet = vi.fn<SessionGetFn>((input, options) => {
        if (input.sessionID === 'next') {
          return Promise.resolve(sessionRecord('next', { time: { created: 0, updated: 1 } }))
        }
        return new Promise<SessionInfo>((_, reject) => {
          options?.signal?.addEventListener('abort', () => {
            reject(abortRejection())
          })
        })
      })
      const client = makeClient({ sessionGet })
      const { registry } = createFixture(client)
      const service = new UsageService(registry, () => 0)
      const first = service.getSessionUsage({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 'one' })
      const second = service.getSessionUsage({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 'two' })
      await vi.advanceTimersByTimeAsync(0)
      expect(sessionGet).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(20_000)
      expect(await first).toEqual(timeoutResponse())
      expect(await second).toEqual(timeoutResponse())
      const third = availableUsage(
        await service.getSessionUsage({ serverId: LOCAL_OPENCODE_SERVER_ID, sessionId: 'next' }),
      )
      expect(third.sessionId).toBe('next')
    } finally {
      vi.useRealTimers()
    }
  })

  it('times out a breakdown when message list hangs', async () => {
    vi.useFakeTimers()
    try {
      const root = sessionRecord('root', { time: { created: 0, updated: 1 } })
      const sessionGet = vi.fn<SessionGetFn>(async () => root)
      const messageList = vi.fn<MessageListFn>(() => new Promise<never>(() => undefined))
      const client = makeClient({ sessionGet, messageList })
      const { registry } = createFixture(client)
      const service = new UsageService(registry, () => 0)
      const request = service.getSessionUsageBreakdown({
        serverId: LOCAL_OPENCODE_SERVER_ID,
        sessionId: 'root',
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(messageList).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(20_000)
      expect(await request).toEqual(timeoutResponse())
    } finally {
      vi.useRealTimers()
    }
  })

  it('times out when the deadline fires during catalog loading', async () => {
    vi.useFakeTimers()
    try {
      const root = sessionRecord('root', { time: { created: 0, updated: 1 } })
      const sessionGet = vi.fn<SessionGetFn>(
        () =>
          new Promise<SessionInfo>((resolve) => {
            setTimeout(() => resolve(root), 16_000)
          }),
      )
      const messageList = vi.fn<MessageListFn>(async () => ({ data: [], cursor: { next: null } }))
      const modelList = vi.fn<ModelListFn>(() => new Promise<never>(() => undefined))
      const providerList = vi.fn<ProviderListFn>(() => new Promise<never>(() => undefined))
      const client = makeClient({ sessionGet, messageList, modelList, providerList })
      const { registry } = createFixture(client)
      const service = new UsageService(registry, () => 0)
      const request = service.getSessionUsageBreakdown({
        serverId: LOCAL_OPENCODE_SERVER_ID,
        sessionId: 'root',
      })
      await vi.advanceTimersByTimeAsync(0)
      await vi.advanceTimersByTimeAsync(16_000)
      expect(modelList).toHaveBeenCalledTimes(1)
      expect(providerList).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(4_000)
      expect(await request).toEqual(timeoutResponse())
    } finally {
      vi.useRealTimers()
    }
  })

  it('reads a linked server through its own client without touching the local client', async () => {
    const localRoot = sessionRecord('root', { cost: 99 })
    const localSessionGet = vi.fn<SessionGetFn>(async () => localRoot)
    const localSessionList = vi.fn<SessionListFn>(async () => ({ data: [], cursor: { next: null } }))
    const localMessageList = vi.fn<MessageListFn>(async () => ({ data: [], cursor: { next: null } }))
    const localClient = makeClient({
      sessionGet: localSessionGet,
      sessionList: localSessionList,
      messageList: localMessageList,
    })

    const linkedRoot = sessionRecord('root', { cost: 4, tokens: tokenInfo({ input: 10 }), time: { created: 0, updated: 1 } })
    const linkedSessionGet = vi.fn<SessionGetFn>(async () => linkedRoot)
    const linkedSessionList = vi.fn<SessionListFn>(async () => ({ data: [], cursor: { next: null } }))
    const linkedMessageList = vi.fn<MessageListFn>(async () => ({
      data: [assistantMessage({ id: 'linked_m', cost: 4, tokens: tokenInfo({ input: 10 }) })],
      cursor: { next: null },
    }))
    const linkedClient = makeClient({
      sessionGet: linkedSessionGet,
      sessionList: linkedSessionList,
      messageList: linkedMessageList,
    })
    const { registry, ids } = createFixture(localClient, [{ name: 'Linked', client: linkedClient }])
    const linkedId = requireId(ids, 'Linked')
    const service = new UsageService(registry, () => 0)

    const totals = availableUsage(await service.getSessionUsage({ serverId: linkedId, sessionId: 'root' }))
    expect(totals.serverId).toBe(linkedId)
    expect(totals.cost).toBe(4)
    const breakdown = availableBreakdown(
      await service.getSessionUsageBreakdown({ serverId: linkedId, sessionId: 'root' }),
    )
    expect(breakdown.serverId).toBe(linkedId)
    expect(breakdown.steps).toBe(1)

    expect(linkedSessionGet).toHaveBeenCalledTimes(2)
    expect(linkedSessionList).toHaveBeenCalled()
    expect(linkedMessageList).toHaveBeenCalledTimes(1)
    expect(localSessionGet).not.toHaveBeenCalled()
    expect(localSessionList).not.toHaveBeenCalled()
    expect(localMessageList).not.toHaveBeenCalled()
  })
})
