import { afterEach, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import { z } from 'zod'
import type { Database } from 'bun:sqlite'
import { ClientError, type SessionMessageAssistant, type SessionStatsInfo } from '@opencode-manager/shared/opencode'
import {
  LOCAL_OPENCODE_SERVER_ID,
  SessionUsageBreakdownResponseSchema,
  SessionUsageResponseSchema,
  UsageReportResponseSchema,
  type UsageRange,
} from '@opencode-manager/shared/schemas'
import { createAuthMiddleware } from '../../src/auth/middleware'
import type { Session } from '../../src/auth'
import type { AuthSessionReader } from '../../src/routes/auth'
import { createUsageRoutes } from '../../src/routes/usage'
import { OpenCodeServerRegistry } from '../../src/services/opencode-server-registry'
import { UsageService } from '../../src/services/usage/service'
import { buildUsageWindows } from '../../src/services/usage/windows'
import type { OpenCodeClient } from '../../src/services/opencode/client'
import { ServiceError } from '../../src/utils/service-error'
import {
  createStubOpenCodeClient,
  sessionInfo,
  type OpenCodeApiOverrides,
} from '../helpers/stub-opencode-client'
import { readJson } from '../helpers/read-json'
import { createTestDatabase } from '../helpers/test-database'

const ErrorSchema = z.object({ error: z.string() })

type ServerOverrides = NonNullable<OpenCodeApiOverrides['server']>
type InfoFn = NonNullable<ServerOverrides['info']>
type ExperimentalOverrides = NonNullable<OpenCodeApiOverrides['experimental']>
type SessionOverrides = NonNullable<ExperimentalOverrides['session']>
type StatsFn = NonNullable<SessionOverrides['stats']>
type ModelOverrides = NonNullable<OpenCodeApiOverrides['model']>
type ModelListFn = NonNullable<ModelOverrides['list']>
type ProviderOverrides = NonNullable<OpenCodeApiOverrides['provider']>
type ProviderListFn = NonNullable<ProviderOverrides['list']>
type ApiSessionOverrides = NonNullable<OpenCodeApiOverrides['session']>
type SessionGetFn = NonNullable<ApiSessionOverrides['get']>
type SessionListFn = NonNullable<ApiSessionOverrides['list']>
type MessageOverrides = NonNullable<OpenCodeApiOverrides['message']>
type MessageListFn = NonNullable<MessageOverrides['list']>

const NOW = Date.UTC(2026, 5, 15, 12, 34, 56, 789)
const TIMEZONE = 'America/New_York'
const LOCAL_NAME = 'The local OpenCode server'

const EMPTY_STATS: SessionStatsInfo = {
  range: { from: 0, to: 0 },
  sessions: 0,
  subagents: 0,
  prompts: 0,
  steps: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  cost: 0,
  tools: { mode: 'none' },
  activeDays: 0,
  streak: 0,
  activity: [],
  models: [],
}

let testDb: Database | undefined

afterEach(() => {
  testDb?.close()
  testDb = undefined
})

function makeClient(
  options: {
    info?: InfoFn
    stats?: StatsFn
    sessionGet?: SessionGetFn
    sessionList?: SessionListFn
    messageList?: MessageListFn
  } = {},
): OpenCodeClient {
  const info = options.info ?? vi.fn<InfoFn>(async () => ({
    version: '2.0.15',
    pid: 1,
    urls: [],
    paths: { tmp: '/tmp' },
  }))
  const stats = options.stats ?? vi.fn<StatsFn>(async () => EMPTY_STATS)
  const sessionGet =
    options.sessionGet ?? vi.fn<SessionGetFn>(async (input) => sessionInfo({ id: input.sessionID }))
  const sessionList =
    options.sessionList ?? vi.fn<SessionListFn>(async () => ({ data: [], cursor: { next: null } }))
  const messageList =
    options.messageList ?? vi.fn<MessageListFn>(async () => ({ data: [], cursor: { next: null } }))
  return createStubOpenCodeClient({
    api: {
      server: { info },
      model: {
        list: vi.fn<ModelListFn>(async () => ({ location: { directory: '/tmp/repo' }, data: [] })),
      },
      provider: {
        list: vi.fn<ProviderListFn>(async () => ({ location: { directory: '/tmp/repo' }, data: [] })),
      },
      session: { get: sessionGet, list: sessionList },
      message: { list: messageList },
      experimental: { session: { stats } },
    },
  })
}

function createService(client: OpenCodeClient): UsageService {
  testDb = createTestDatabase()
  const registry = new OpenCodeServerRegistry(testDb, client)
  return new UsageService(registry, () => NOW)
}

type UsageRoutesService = Pick<UsageService, 'getReport' | 'getSessionUsage' | 'getSessionUsageBreakdown'>

function fakeSessionMethods() {
  return {
    getSessionUsage: vi.fn<UsageService['getSessionUsage']>(async () => ({
      status: 'unavailable' as const,
      serverId: LOCAL_OPENCODE_SERVER_ID,
      servers: [],
    })),
    getSessionUsageBreakdown: vi.fn<UsageService['getSessionUsageBreakdown']>(async () => ({
      status: 'unavailable' as const,
      serverId: LOCAL_OPENCODE_SERVER_ID,
      servers: [],
    })),
  }
}

function createApp(service: UsageRoutesService): Hono {
  const app = new Hono()
  app.route('/usage', createUsageRoutes(service))
  return app
}

describe('usage routes', () => {
  it('serves report bars for every range with local server default', async () => {
    const app = createApp(createService(makeClient()))
    const cases: Array<{ range: UsageRange; unit: 'hour' | 'day'; count: number }> = [
      { range: '24h', unit: 'hour', count: 24 },
      { range: '7d', unit: 'day', count: 7 },
      { range: '30d', unit: 'day', count: 30 },
      { range: '90d', unit: 'day', count: 90 },
    ]

    for (const { range, unit, count } of cases) {
      const response = await app.request(`/usage?range=${range}&timezone=${encodeURIComponent(TIMEZONE)}`)

      expect(response.status).toBe(200)
      const body = await readJson(response, UsageReportResponseSchema)
      expect(body.status).toBe('available')
      if (body.status !== 'available') throw new Error('Expected available report')
      const windows = buildUsageWindows(range, TIMEZONE, NOW)
      expect(body.range).toBe(range)
      expect(body.timezone).toBe(TIMEZONE)
      expect(body.serverId).toBe(LOCAL_OPENCODE_SERVER_ID)
      expect(body.bucketUnit).toBe(unit)
      expect(body.from).toBe(windows.from)
      expect(body.to).toBe(windows.to)
      expect(body.buckets).toHaveLength(count)
      expect(body.buckets).toHaveLength(windows.windows.length)
      const bounds = body.buckets.map((bucket) => ({ start: bucket.start, end: bucket.end }))
      const expectedBounds = windows.windows.map((window) => ({ start: window.start, end: window.end }))
      expect(bounds).toEqual(expectedBounds)
    }
  })

  it('forwards parsed query filters to the service', async () => {
    const getReport = vi.fn<UsageService['getReport']>(async () => ({
      status: 'unavailable',
      serverId: 'all',
      servers: [],
    }))
    const app = createApp({ getReport, ...fakeSessionMethods() })
    const response = await app.request(
      '/usage?range=7d&timezone=UTC&serverId=all&provider=openai&provider=anthropic&model=openai/gpt&model=anthropic/claude%23high',
    )

    expect(response.status).toBe(200)
    expect(await readJson(response, UsageReportResponseSchema)).toEqual({
      status: 'unavailable',
      serverId: 'all',
      servers: [],
    })
    expect(getReport).toHaveBeenCalledTimes(1)
    expect(getReport).toHaveBeenCalledWith({
      range: '7d',
      timezone: 'UTC',
      serverId: 'all',
      providers: ['openai', 'anthropic'],
      models: [
        { providerID: 'openai', id: 'gpt' },
        { providerID: 'anthropic', id: 'claude', variant: 'high' },
      ],
    })
  })

  it('rejects invalid query parameters without calling the service', async () => {
    const getReport = vi.fn<UsageService['getReport']>(async () => ({
      status: 'unavailable',
      serverId: LOCAL_OPENCODE_SERVER_ID,
      servers: [],
    }))
    const app = createApp({ getReport, ...fakeSessionMethods() })
    const paths = [
      '/usage?timezone=UTC',
      '/usage?range=24h',
      '/usage?range=1y&timezone=UTC',
      '/usage?range=24h&timezone=Mars%2FOlympus',
      '/usage?model=not-a-model',
      '/usage?range=24h&timezone=UTC&model=not-a-model',
      '/usage?range=24h&timezone=UTC&serverId=local&provider=openai&model=not-a-model',
    ]

    for (const path of paths) {
      const response = await app.request(path)

      expect(response.status).toBe(400)
      const body = await readJson(response, ErrorSchema)
      expect(body.error.length).toBeGreaterThan(0)
    }
    expect(getReport).not.toHaveBeenCalled()
  })

  it('returns 401 without a session and does not call the service', async () => {
    const getSession = vi.fn<AuthSessionReader['getSession']>(async () => null)
    const getReport = vi.fn<UsageService['getReport']>(async () => ({
      status: 'unavailable',
      serverId: LOCAL_OPENCODE_SERVER_ID,
      servers: [],
    }))
    const app = new Hono<{ Variables: { session: Session['session']; user: Session['user'] } }>()
    app.use('/*', createAuthMiddleware({ api: { getSession } }))
    app.route('/usage', createUsageRoutes({ getReport, ...fakeSessionMethods() }))

    const response = await app.request('/usage?range=24h&timezone=UTC')

    expect(response.status).toBe(401)
    expect(await readJson(response, ErrorSchema)).toEqual({ error: 'Unauthorized' })
    expect(getReport).not.toHaveBeenCalled()
  })

  it('returns 404 for an unknown server id', async () => {
    const app = createApp(createService(makeClient()))
    const response = await app.request('/usage?range=24h&timezone=UTC&serverId=srv_missing')

    expect(response.status).toBe(404)
    expect(await readJson(response, ErrorSchema)).toEqual({ error: 'OpenCode server not found: srv_missing' })
  })

  it('returns 200 with unavailable details when the local server is unreachable', async () => {
    const client = makeClient({
      info: vi.fn<InfoFn>(async () => {
        throw new ClientError('Transport', { cause: new Error('connect ECONNREFUSED') })
      }),
    })
    const app = createApp(createService(client))
    const response = await app.request('/usage?range=24h&timezone=UTC')

    expect(response.status).toBe(200)
    expect(await readJson(response, UsageReportResponseSchema)).toEqual({
      status: 'unavailable',
      serverId: LOCAL_OPENCODE_SERVER_ID,
      servers: [
        {
          serverId: LOCAL_OPENCODE_SERVER_ID,
          name: LOCAL_NAME,
          status: 'unavailable',
          reason: 'unreachable',
          message: 'The local OpenCode server could not be reached.',
        },
      ],
    })
  })

  it('returns 200 with unsupported details when usage stats are missing', async () => {
    const client = makeClient({
      stats: vi.fn<StatsFn>(async () => {
        throw new ClientError('UnexpectedStatus', { cause: { status: 404 } })
      }),
    })
    const app = createApp(createService(client))
    const response = await app.request('/usage?range=24h&timezone=UTC')

    expect(response.status).toBe(200)
    expect(await readJson(response, UsageReportResponseSchema)).toEqual({
      status: 'unavailable',
      serverId: LOCAL_OPENCODE_SERVER_ID,
      servers: [
        {
          serverId: LOCAL_OPENCODE_SERVER_ID,
          name: LOCAL_NAME,
          status: 'unavailable',
          reason: 'unsupported',
          message: 'The local OpenCode server does not provide usage statistics.',
        },
      ],
    })
  })

  it('returns 502 when the service fails unexpectedly', async () => {
    const getReport = vi.fn<UsageService['getReport']>(async () => {
      throw new Error('usage backend down')
    })
    const app = createApp({ getReport, ...fakeSessionMethods() })
    const response = await app.request('/usage?range=24h&timezone=UTC')

    expect(response.status).toBe(502)
    expect(await readJson(response, ErrorSchema)).toEqual({ error: 'usage backend down' })
  })

  it('serves session usage with local server default', async () => {
    const sessionGet = vi.fn<SessionGetFn>(async ({ sessionID }) =>
      sessionInfo({
        id: sessionID,
        cost: 2.5,
        tokens: { input: 10, output: 5, reasoning: 2, cache: { read: 4, write: 1 } },
      }),
    )
    const app = createApp(createService(makeClient({ sessionGet })))
    const response = await app.request('/usage/sessions/ses_123')

    expect(response.status).toBe(200)
    expect(await readJson(response, SessionUsageResponseSchema)).toEqual({
      status: 'available',
      serverId: LOCAL_OPENCODE_SERVER_ID,
      sessionId: 'ses_123',
      subagents: 0,
      cost: 2.5,
      tokens: { input: 10, output: 5, reasoning: 2, cacheRead: 4, cacheWrite: 1, total: 22 },
    })
    expect(sessionGet).toHaveBeenCalledWith({ sessionID: 'ses_123' }, { signal: expect.any(AbortSignal) })
  })

  it('serves session usage breakdown', async () => {
    const sessionGet = vi.fn<SessionGetFn>(async ({ sessionID }) =>
      sessionInfo({
        id: sessionID,
        cost: 0.5,
        tokens: { input: 10, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: 0, updated: 1 },
      }),
    )
    const messages: SessionMessageAssistant[] = [
      {
        id: 'm1',
        time: { created: 1000 },
        type: 'assistant',
        agent: 'build',
        model: { id: 'gpt', providerID: 'openai' },
        content: [],
        cost: 0.5,
        tokens: { input: 10, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      },
    ]
    const messageList = vi.fn<MessageListFn>(async () => ({ data: messages, cursor: { next: null } }))
    const app = createApp(createService(makeClient({ sessionGet, messageList })))
    const response = await app.request('/usage/sessions/ses_123/breakdown')

    expect(response.status).toBe(200)
    const body = await readJson(response, SessionUsageBreakdownResponseSchema)
    expect(body.status).toBe('available')
    if (body.status !== 'available') throw new Error('Expected available breakdown')
    expect(body.serverId).toBe(LOCAL_OPENCODE_SERVER_ID)
    expect(body.sessionId).toBe('ses_123')
    expect(body.steps).toBe(1)
    expect(body.truncated).toBe(false)
    expect(body.other).toBeNull()
    expect(body.tokensPerSecond).toBeNull()
    expect(body.providers).toHaveLength(1)
  })

  it('rejects serverId=all and empty serverId for session routes without calling the service', async () => {
    const getReport = vi.fn<UsageService['getReport']>(async () => ({
      status: 'unavailable' as const,
      serverId: LOCAL_OPENCODE_SERVER_ID,
      servers: [],
    }))
    const service = { getReport, ...fakeSessionMethods() }
    const app = createApp(service)
    const paths = [
      '/usage/sessions/ses_1?serverId=all',
      '/usage/sessions/ses_1/breakdown?serverId=all',
      '/usage/sessions/ses_1?serverId=',
      '/usage/sessions/ses_1/breakdown?serverId=',
    ]

    for (const path of paths) {
      const response = await app.request(path)
      expect(response.status).toBe(400)
      const body = await readJson(response, ErrorSchema)
      expect(body.error.length).toBeGreaterThan(0)
    }
    expect(service.getSessionUsage).not.toHaveBeenCalled()
    expect(service.getSessionUsageBreakdown).not.toHaveBeenCalled()
  })

  it('returns 404 for an unknown session on both session routes', async () => {
    const notFound = Object.assign(new Error('Session not found: ses_missing'), { _tag: 'SessionNotFoundError' })
    const sessionGet = vi.fn<SessionGetFn>(async () => {
      throw notFound
    })
    const app = createApp(createService(makeClient({ sessionGet })))
    const paths = ['/usage/sessions/ses_missing', '/usage/sessions/ses_missing/breakdown']

    for (const path of paths) {
      const response = await app.request(path)
      expect(response.status).toBe(404)
      expect(await readJson(response, ErrorSchema)).toEqual({ error: 'Session not found: ses_missing' })
    }
  })

  it('returns 200 unavailable for unreachable servers on session routes', async () => {
    const sessionGet = vi.fn<SessionGetFn>(async () => {
      throw new ClientError('Transport', { cause: new Error('connect ECONNREFUSED') })
    })
    const app = createApp(createService(makeClient({ sessionGet })))
    const paths = ['/usage/sessions/ses_1', '/usage/sessions/ses_1/breakdown']
    const schema = z.union([SessionUsageResponseSchema, SessionUsageBreakdownResponseSchema])

    for (const path of paths) {
      const response = await app.request(path)
      expect(response.status).toBe(200)
      const body = await readJson(response, schema)
      expect(body.status).toBe('unavailable')
      if (body.status !== 'unavailable') throw new Error('Expected unavailable response')
      expect(body.servers).toEqual([
        {
          serverId: LOCAL_OPENCODE_SERVER_ID,
          name: LOCAL_NAME,
          status: 'unavailable',
          reason: 'unreachable',
          message: `${LOCAL_NAME} could not be reached.`,
        },
      ])
    }
  })

  it('forwards serverId to the session services and maps service errors', async () => {
    const service = {
      getReport: vi.fn<UsageService['getReport']>(async () => ({
        status: 'unavailable' as const,
        serverId: LOCAL_OPENCODE_SERVER_ID,
        servers: [],
      })),
      getSessionUsage: vi.fn<UsageService['getSessionUsage']>(async () => ({
        status: 'unavailable' as const,
        serverId: 'srv_remote',
        servers: [],
      })),
      getSessionUsageBreakdown: vi.fn<UsageService['getSessionUsageBreakdown']>(async () => ({
        status: 'unavailable' as const,
        serverId: 'srv_remote',
        servers: [],
      })),
    }
    const app = createApp(service)

    const usageResponse = await app.request('/usage/sessions/ses_7?serverId=srv_remote')
    expect(usageResponse.status).toBe(200)
    expect(await readJson(usageResponse, SessionUsageResponseSchema)).toEqual({
      status: 'unavailable',
      serverId: 'srv_remote',
      servers: [],
    })
    expect(service.getSessionUsage).toHaveBeenCalledWith({ serverId: 'srv_remote', sessionId: 'ses_7' })

    const breakdownResponse = await app.request('/usage/sessions/ses_8/breakdown?serverId=srv_remote')
    expect(breakdownResponse.status).toBe(200)
    expect(await readJson(breakdownResponse, SessionUsageBreakdownResponseSchema)).toEqual({
      status: 'unavailable',
      serverId: 'srv_remote',
      servers: [],
    })
    expect(service.getSessionUsageBreakdown).toHaveBeenCalledWith({ serverId: 'srv_remote', sessionId: 'ses_8' })

    await app.request('/usage/sessions/ses_9')
    expect(service.getSessionUsage).toHaveBeenCalledWith({
      serverId: LOCAL_OPENCODE_SERVER_ID,
      sessionId: 'ses_9',
    })

    service.getSessionUsage = vi.fn<UsageService['getSessionUsage']>(async () => {
      throw new ServiceError('A session belongs to one server', 400)
    })
    const guarded = await app.request('/usage/sessions/ses_10')
    expect(guarded.status).toBe(400)
    expect(await readJson(guarded, ErrorSchema)).toEqual({ error: 'A session belongs to one server' })

    const missingServer = await createApp(createService(makeClient())).request(
      '/usage/sessions/ses_1?serverId=srv_missing',
    )
    expect(missingServer.status).toBe(404)
    expect(await readJson(missingServer, ErrorSchema)).toEqual({ error: 'OpenCode server not found: srv_missing' })
  })
})
