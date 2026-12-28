import { afterEach, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import { z } from 'zod'
import type { Database } from 'bun:sqlite'
import { ClientError, type SessionStatsInfo } from '@opencode-manager/shared/opencode'
import {
  LOCAL_OPENCODE_SERVER_ID,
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
import {
  createStubOpenCodeClient,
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

function makeClient(options: { info?: InfoFn; stats?: StatsFn } = {}): OpenCodeClient {
  const info = options.info ?? vi.fn<InfoFn>(async () => ({
    version: '2.0.15',
    pid: 1,
    urls: [],
    paths: { tmp: '/tmp' },
  }))
  const stats = options.stats ?? vi.fn<StatsFn>(async () => EMPTY_STATS)
  return createStubOpenCodeClient({
    api: {
      server: { info },
      model: {
        list: vi.fn<ModelListFn>(async () => ({ location: { directory: '/tmp/repo' }, data: [] })),
      },
      provider: {
        list: vi.fn<ProviderListFn>(async () => ({ location: { directory: '/tmp/repo' }, data: [] })),
      },
      experimental: { session: { stats } },
    },
  })
}

function createService(client: OpenCodeClient): UsageService {
  testDb = createTestDatabase()
  const registry = new OpenCodeServerRegistry(testDb, client)
  return new UsageService(registry, () => NOW)
}

function createApp(service: Pick<UsageService, 'getReport'>): Hono {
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
    const app = createApp({ getReport })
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
    const app = createApp({ getReport })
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
    app.route('/usage', createUsageRoutes({ getReport }))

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
    const app = createApp({ getReport })
    const response = await app.request('/usage?range=24h&timezone=UTC')

    expect(response.status).toBe(502)
    expect(await readJson(response, ErrorSchema)).toEqual({ error: 'usage backend down' })
  })
})
