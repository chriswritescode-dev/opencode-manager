import { AxeBuilder } from '@axe-core/playwright'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { join } from 'node:path'
import { type APIRequestContext, type Page, request as playwrightRequest } from '@playwright/test'
import { z } from 'zod'
import { MANAGER_COLOR_THEME_ID } from '../shared/src/themes'
import { LOCAL_OPENCODE_SERVER_ID } from '../shared/src/schemas/opencode-servers'
import {
  SessionUsageBreakdownResponseSchema,
  SessionUsageResponseSchema,
  USAGE_ALL_SERVERS_ID,
  UsageReportResponseSchema,
  type UsageReport,
  type UsageReportResponse,
  type UsageServerResult,
} from '../shared/src/schemas/usage'
import { formatCompactTokens } from '../frontend/src/lib/contextUsage'
import { BASE_URL, E2E_TMP, STORAGE_STATE, createServerEnv } from './env'
import { test, expect } from './fixtures'
import { createMockRepo, startMockProvider, type MockProvider, type MockRepo } from './mockProvider'

const MOCK_REPO_NAME = 'e2e-usage-mock-repo'
const LINKED_SERVER_NAME = 'E2E Usage Linked'
const LINKED_PASSWORD = 'e2e-usage-linked-password'
const LINKED_ROOT = join(E2E_TMP, 'usage-linked-server')
const THEMES = ['dark', 'light'] as const

const SettingsResponseSchema = z.looseObject({
  preferences: z.record(z.string(), z.unknown()).optional(),
})

const LinkedInfoSchema = z.looseObject({
  version: z.string().min(1),
})

const AppearanceSnapshotSchema = z.looseObject({
  dark: z.boolean().optional(),
  tokens: z.unknown().nullable().optional(),
})

const SessionStatsResponseSchema = z.object({
  data: z.object({
    tokens: z.object({
      input: z.number(),
      output: z.number(),
      reasoning: z.number(),
      cache: z.object({
        read: z.number(),
        write: z.number(),
      }),
    }),
  }),
})

let mockProvider: MockProvider
let mockRepo: MockRepo
let api: APIRequestContext
let linkedProcess: ChildProcess | undefined
let linkedPort = 0
let linkedServerId = ''

function requireAvailableReport(value: UsageReportResponse): UsageReport {
  expect(value.status).toBe('available')
  if (value.status !== 'available') {
    throw new Error(`Usage report unavailable for ${value.serverId}`)
  }
  return value
}

async function getReport(query: string): Promise<UsageReportResponse> {
  const response = await api.get(`/api/usage?${query}`)
  expect(response.status()).toBe(200)
  return UsageReportResponseSchema.parse(await response.json())
}

async function fetchStatsTotal(prefix: string): Promise<number> {
  const now = Date.now()
  const from = now - 24 * 60 * 60 * 1000
  const response = await api.get(
    `${prefix}/api/experimental/session/stats?from=${from}&to=${now}&timezone=UTC&tools=none`,
  )
  if (!response.ok()) return 0
  const body = SessionStatsResponseSchema.parse(await response.json())
  const { tokens } = body.data
  return tokens.input + tokens.output + tokens.reasoning + tokens.cache.read + tokens.cache.write
}

function getUnusedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const parsed = z.object({ port: z.number() }).safeParse(server.address())
      server.close((error) => {
        if (error) {
          reject(error)
          return
        }
        if (!parsed.success) {
          reject(new Error('Failed to allocate a local TCP port'))
          return
        }
        resolve(parsed.data.port)
      })
    })
  })
}

function isPortOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port })
    let settled = false
    const finish = (open: boolean) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(open)
    }
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
    socket.setTimeout(500, () => finish(false))
  })
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true)
  }
  return new Promise((resolve) => {
    const onExit = () => {
      clearTimeout(timer)
      resolve(true)
    }
    const timer = setTimeout(() => {
      child.off('exit', onExit)
      resolve(false)
    }, timeoutMs)
    child.once('exit', onExit)
  })
}

async function stopLinkedServer(): Promise<void> {
  const child = linkedProcess
  if (child !== undefined) {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = waitForExit(child, 10_000)
      child.kill('SIGTERM')
      const stopped = await exited
      if (!stopped) {
        const killed = waitForExit(child, 5_000)
        child.kill('SIGKILL')
        await killed
      }
    }
    linkedProcess = undefined
  }
  const port = linkedPort
  linkedPort = 0
  if (port > 0) {
    await expect.poll(() => isPortOpen(port), { timeout: 15_000 }).toBe(false)
  }
}

async function useManagerTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.route(
    (url) => url.pathname === '/api/settings',
    async (route) => {
      if (route.request().method() !== 'GET') {
        await route.continue()
        return
      }
      const response = await route.fetch()
      const body = SettingsResponseSchema.parse(await response.json())
      await route.fulfill({
        response,
        json: {
          ...body,
          preferences: { ...body.preferences, theme, colorTheme: MANAGER_COLOR_THEME_ID },
        },
      })
    },
  )
}

async function expectManagerTheme(page: Page, dark: boolean): Promise<void> {
  await expect
    .poll(
      async () => {
        const raw = await page.evaluate(() => window.localStorage.getItem('ocm-appearance'))
        if (raw === null) return false
        const parsed = AppearanceSnapshotSchema.safeParse(JSON.parse(raw))
        return parsed.success && parsed.data.dark === dark && parsed.data.tokens === null
      },
      { timeout: 30_000, message: 'Manager appearance theme did not apply' },
    )
    .toBe(true)
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((animation) => animation instanceof CSSTransition)
        .map((animation) => animation.finished),
    ),
  )
}

async function runSurfaceAxe(page: Page, selector: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .include(selector)
    .withRules(['color-contrast', 'target-size'])
    .analyze()

  expect(results.violations).toEqual([])
  expect(results.passes.map((rule) => rule.id)).toEqual(
    expect.arrayContaining(['color-contrast', 'target-size']),
  )
}

async function usePartialUsageReport(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname === '/api/usage',
    async (route) => {
      if (route.request().method() !== 'GET') {
        await route.continue()
        return
      }
      const response = await route.fetch()
      const body = UsageReportResponseSchema.parse(await response.json())
      if (body.status !== 'available') {
        await route.fulfill({ response, json: body })
        return
      }
      const unavailable: UsageServerResult = {
        serverId: linkedServerId,
        name: LINKED_SERVER_NAME,
        status: 'unavailable',
        reason: 'unreachable',
        message: `${LINKED_SERVER_NAME} could not be reached.`,
      }
      const servers = [
        ...body.servers.filter((server) => server.serverId !== linkedServerId),
        unavailable,
      ]
      await route.fulfill({ response, json: { ...body, servers } })
    },
  )
}

test.describe('usage', () => {
  test.describe.configure({ mode: 'serial', timeout: 180_000 })

  test.beforeAll(async () => {
    mockProvider = await startMockProvider()
    mockRepo = await createMockRepo(MOCK_REPO_NAME, mockProvider.port)
    mockProvider.setReply('Reply from the usage mock provider.')

    api = await playwrightRequest.newContext({ baseURL: BASE_URL, storageState: STORAGE_STATE })

    const localPrompt = await api.post(`/api/opencode/api/session/${mockRepo.sessionId}/prompt`, {
      data: { text: 'Record usage on the local server.' },
    })
    if (!localPrompt.ok()) {
      throw new Error(`local prompt failed: ${localPrompt.status()} ${await localPrompt.text()}`)
    }

    linkedPort = await getUnusedPort()
    rmSync(LINKED_ROOT, { recursive: true, force: true })
    const linkedHome = join(LINKED_ROOT, 'home')
    const linkedTmp = join(LINKED_ROOT, 'tmp')
    const linkedRun = join(LINKED_ROOT, 'run')
    const linkedData = join(LINKED_ROOT, 'data')
    const linkedConfig = join(LINKED_ROOT, 'config')
    const linkedCache = join(LINKED_ROOT, 'cache')
    const linkedState = join(LINKED_ROOT, 'state')
    for (const directory of [linkedHome, linkedTmp, linkedRun, linkedData, linkedConfig, linkedCache, linkedState]) {
      mkdirSync(directory, { recursive: true })
    }

    let linkedStderr = ''
    let linkedExit: string | null = null
    linkedProcess = spawn(
      createServerEnv().OPENCODE_BIN,
      ['serve', '--port', String(linkedPort), '--hostname', '127.0.0.1'],
      {
        cwd: linkedHome,
        env: {
          ...process.env,
          HOME: linkedHome,
          TMPDIR: linkedTmp,
          XDG_RUNTIME_DIR: linkedRun,
          XDG_DATA_HOME: linkedData,
          XDG_CONFIG_HOME: linkedConfig,
          XDG_CACHE_HOME: linkedCache,
          XDG_STATE_HOME: linkedState,
          OPENCODE_SERVER_PASSWORD: LINKED_PASSWORD,
        },
        stdio: ['ignore', 'ignore', 'pipe'],
      },
    )
    linkedProcess.stderr?.on('data', (chunk: Buffer) => {
      linkedStderr += chunk.toString('utf8')
    })
    linkedProcess.once('exit', (code, signal) => {
      linkedExit = `code=${code} signal=${signal}`
    })
    linkedProcess.once('error', (error) => {
      linkedExit = `error=${error.message}`
    })

    const linkedBaseUrl = `http://127.0.0.1:${linkedPort}`
    const basicAuth = `Basic ${Buffer.from(`opencode:${LINKED_PASSWORD}`).toString('base64')}`
    await expect
      .poll(
        async () => {
          if (linkedExit !== null) {
            throw new Error(`Linked OpenCode exited before ready (${linkedExit}): ${linkedStderr}`)
          }
          try {
            const response = await fetch(`${linkedBaseUrl}/api/info`, {
              headers: { Authorization: basicAuth },
            })
            if (response.status !== 200) return null
            const parsed = LinkedInfoSchema.safeParse(await response.json())
            return parsed.success ? parsed.data.version : null
          } catch {
            return null
          }
        },
        { timeout: 60_000, message: 'Linked OpenCode server did not become ready' },
      )
      .not.toBeNull()

    const linkResponse = await api.post('/api/opencode-servers', {
      data: { name: LINKED_SERVER_NAME, baseUrl: linkedBaseUrl, password: LINKED_PASSWORD },
    })
    if (linkResponse.status() !== 201) {
      throw new Error(`link server failed: ${linkResponse.status()} ${await linkResponse.text()}`)
    }
    const linked = z
      .object({
        server: z.object({ id: z.string() }),
        test: z.object({ ok: z.literal(true) }),
      })
      .parse(await linkResponse.json())
    linkedServerId = linked.server.id

    const linkedSessionResponse = await api.post(`/api/opencode/servers/${linkedServerId}/api/session`, {
      data: { location: { directory: mockRepo.fullPath } },
    })
    if (!linkedSessionResponse.ok()) {
      throw new Error(
        `linked session failed: ${linkedSessionResponse.status()} ${await linkedSessionResponse.text()}`,
      )
    }
    const linkedSession = z.object({ data: z.object({ id: z.string() }) }).parse(await linkedSessionResponse.json())

    const linkedPrompt = await api.post(
      `/api/opencode/servers/${linkedServerId}/api/session/${linkedSession.data.id}/prompt`,
      { data: { text: 'Record usage on the linked server.' } },
    )
    if (!linkedPrompt.ok()) {
      throw new Error(`linked prompt failed: ${linkedPrompt.status()} ${await linkedPrompt.text()}`)
    }

    await expect
      .poll(() => fetchStatsTotal('/api/opencode'), {
        timeout: 60_000,
        message: 'Local usage tokens did not arrive',
      })
      .toBeGreaterThan(0)
    await expect
      .poll(() => fetchStatsTotal(`/api/opencode/servers/${linkedServerId}`), {
        timeout: 60_000,
        message: 'Linked usage tokens did not arrive',
      })
      .toBeGreaterThan(0)
  })

  test.afterAll(async () => {
    try {
      if (api && linkedServerId) {
        const response = await api.delete(`/api/opencode-servers/${linkedServerId}`)
        if (!response.ok() && response.status() !== 404) {
          throw new Error(`Failed to delete linked OpenCode server: ${response.status()}`)
        }
      }
    } finally {
      try {
        await stopLinkedServer()
      } finally {
        try {
          if (mockProvider) await mockProvider.close()
        } finally {
          try {
            if (api) await api.dispose()
          } finally {
            rmSync(LINKED_ROOT, { recursive: true, force: true })
          }
        }
      }
    }
  })

  test('reports usage for every range and session usage with breakdown', async () => {
    const rangeCases = [
      { range: '24h', unit: 'hour', buckets: 24 },
      { range: '7d', unit: 'day', buckets: 7 },
      { range: '30d', unit: 'day', buckets: 30 },
      { range: '90d', unit: 'day', buckets: 90 },
    ] as const
    for (const { range, unit, buckets } of rangeCases) {
      const report = requireAvailableReport(await getReport(`range=${range}&timezone=UTC`))
      expect(report.bucketUnit).toBe(unit)
      expect(report.buckets).toHaveLength(buckets)
      const mockProviderEntry = report.providers.find((provider) => provider.providerId === 'mock')
      expect(mockProviderEntry?.steps ?? 0).toBeGreaterThanOrEqual(1)
      expect(report.totals.steps).toBeGreaterThanOrEqual(1)
    }

    const usageResponse = await api.get(`/api/usage/sessions/${mockRepo.sessionId}`)
    expect(usageResponse.status()).toBe(200)
    const sessionUsage = SessionUsageResponseSchema.parse(await usageResponse.json())
    expect(sessionUsage.status).toBe('available')
    if (sessionUsage.status !== 'available') {
      throw new Error('Session usage unavailable')
    }
    expect(sessionUsage.tokens.total).toBeGreaterThan(0)

    const breakdownResponse = await api.get(`/api/usage/sessions/${mockRepo.sessionId}/breakdown`)
    expect(breakdownResponse.status()).toBe(200)
    const breakdown = SessionUsageBreakdownResponseSchema.parse(await breakdownResponse.json())
    expect(breakdown.status).toBe('available')
    if (breakdown.status !== 'available') {
      throw new Error('Session usage breakdown unavailable')
    }
    expect(breakdown.steps).toBeGreaterThanOrEqual(1)
    const modelSteps = breakdown.providers
      .flatMap((provider) => provider.models)
      .reduce((sum, model) => sum + model.steps, 0)
    expect(modelSteps).toBeGreaterThanOrEqual(1)
  })

  test('all servers report equals the sum of local and linked single reports', async () => {
    const local = requireAvailableReport(
      await getReport(`range=24h&timezone=UTC&serverId=${LOCAL_OPENCODE_SERVER_ID}`),
    )
    const linked = requireAvailableReport(await getReport(`range=24h&timezone=UTC&serverId=${linkedServerId}`))
    const all = requireAvailableReport(
      await getReport(`range=24h&timezone=UTC&serverId=${USAGE_ALL_SERVERS_ID}`),
    )

    expect(linked.totals.steps).toBeGreaterThanOrEqual(1)
    expect(all.serverId).toBe(USAGE_ALL_SERVERS_ID)
    const availableIds = all.servers
      .filter((server) => server.status === 'available')
      .map((server) => server.serverId)
      .sort()
    expect(availableIds).toEqual([LOCAL_OPENCODE_SERVER_ID, linkedServerId].sort())
    expect(all.totals.steps).toBe(local.totals.steps + linked.totals.steps)
    expect(all.totals.tokens.total).toBe(local.totals.tokens.total + linked.totals.tokens.total)
    const localSessions = local.totals.sessions
    const linkedSessions = linked.totals.sessions
    expect(localSessions).not.toBeNull()
    expect(linkedSessions).not.toBeNull()
    if (localSessions === null || linkedSessions === null) {
      throw new Error('Missing session totals')
    }
    expect(all.totals.sessions).toBe(localSessions + linkedSessions)
  })

  test.describe('desktop usage surfaces', () => {
    test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false })

    test('dialog shows unpriced cost and filters by provider', async ({ page }) => {
      const report = requireAvailableReport(await getReport('range=24h&timezone=UTC'))
      const mockOption = report.filterOptions.find((option) => option.providerId === 'mock')
      if (!mockOption) throw new Error('Missing mock usage filter option')

      await page.goto('/')
      const sidebar = page.locator('aside[aria-label="Sidebar"]')
      const switcher = sidebar.getByRole('button', { name: /^Switch server, current:/ })
      await expect(switcher).toHaveAccessibleName('Switch server, current: OC Manager')
      await sidebar.getByRole('button', { name: 'Usage', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Usage' })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('heading', { name: 'Totals' })).toBeVisible()

      await dialog.locator('label').filter({ hasText: /^Cost$/ }).click()
      await expect(dialog.getByRole('radio', { name: 'Cost' })).toBeChecked()
      const hero = dialog.locator('section').first()
      await expect(hero.locator('p').first()).toHaveText('—')
      await expect(
        dialog.getByText('100% of tokens come from models without a price, so spend and savings are partial.'),
      ).toBeVisible()

      await dialog.getByRole('button', { name: 'Filter usage', exact: true }).click()
      const providerCheckbox = page.getByRole('checkbox', { name: mockOption.name, exact: true })
      await expect(providerCheckbox).toBeVisible()
      const filteredRequestPromise = page.waitForRequest((request) => {
        if (request.method() !== 'GET') return false
        const url = new URL(request.url())
        return url.pathname === '/api/usage' && url.searchParams.getAll('provider').includes('mock')
      })
      await providerCheckbox.click()
      const filteredRequest = await filteredRequestPromise
      expect(new URL(filteredRequest.url()).searchParams.get('provider')).toBe('mock')
      await page.keyboard.press('Escape')
      await expect(page.locator('[data-usage-server-list]')).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: 'Filter usage, active', exact: true })).toBeVisible()

      await dialog.getByRole('button', { name: 'Filter usage, active', exact: true }).click()
      await expect(page.locator('[data-usage-server-list]')).toBeVisible()
      await page.getByRole('button', { name: 'Reset', exact: true }).click()
      await page.keyboard.press('Escape')
      await expect(page.locator('[data-usage-server-list]')).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: 'Filter usage', exact: true })).toBeVisible()
      const unfilteredRequestPromise = page.waitForRequest((request) => {
        if (request.method() !== 'GET') return false
        const url = new URL(request.url())
        return (
          url.pathname === '/api/usage' &&
          url.searchParams.get('range') === '7d' &&
          !url.searchParams.has('provider')
        )
      })
      await dialog.locator('label').filter({ hasText: /^7d$/ }).click()
      const unfilteredRequest = await unfilteredRequestPromise
      expect(new URL(unfilteredRequest.url()).searchParams.has('provider')).toBe(false)
    })

    test('all servers view leaves the sidebar server selection unchanged', async ({ page }) => {
      const allReport = requireAvailableReport(
        await getReport(`range=24h&timezone=UTC&serverId=${USAGE_ALL_SERVERS_ID}`),
      )
      const allRequests: string[] = []
      page.on('request', (request) => {
        if (request.method() !== 'GET') return
        const url = new URL(request.url())
        if (url.pathname === '/api/usage' && url.searchParams.get('serverId') === USAGE_ALL_SERVERS_ID) {
          allRequests.push(request.url())
        }
      })

      await page.goto('/')
      const sidebar = page.locator('aside[aria-label="Sidebar"]')
      const switcher = sidebar.getByRole('button', { name: /^Switch server, current:/ })
      await expect(switcher).toHaveAccessibleName('Switch server, current: OC Manager')
      const storedBefore = await page.evaluate(() => window.localStorage.getItem('oc:sidebar:server'))
      await sidebar.getByRole('button', { name: 'Usage', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Usage' })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('heading', { name: 'Totals' })).toBeVisible()
      await dialog.locator('label').filter({ hasText: /^Tokens$/ }).click()
      await expect(dialog.getByRole('radio', { name: 'Tokens' })).toBeChecked()

      await dialog.getByRole('button', { name: 'Filter usage', exact: true }).click()
      const serverList = page.locator('[data-usage-server-list]')
      await expect(serverList).toBeVisible()
      const allResponsePromise = page.waitForResponse((response) => {
        if (response.request().method() !== 'GET') return false
        const url = new URL(response.url())
        return url.pathname === '/api/usage' && url.searchParams.get('serverId') === USAGE_ALL_SERVERS_ID
      })
      await serverList.getByRole('button', { name: 'All servers', exact: true }).click()
      const uiAllResponse = await allResponsePromise
      const uiAllReport = requireAvailableReport(UsageReportResponseSchema.parse(await uiAllResponse.json()))
      await page.keyboard.press('Escape')
      await expect(page.locator('[data-usage-server-list]')).toHaveCount(0)

      await expect(dialog.getByText('All servers', { exact: true })).toBeVisible()
      await expect(dialog.getByText(/2 servers/)).toBeVisible()
      expect(uiAllReport.totals.tokens.total).toBe(allReport.totals.tokens.total)
      const hero = dialog.locator('section').first()
      await expect(hero.locator('p').first()).toHaveText(formatCompactTokens(allReport.totals.tokens.total))
      expect(allRequests).toHaveLength(1)

      await dialog.getByRole('button', { name: 'Close', exact: true }).click()
      await expect(dialog).toBeHidden()
      await expect(switcher).toHaveAccessibleName('Switch server, current: OC Manager')
      const storedAfter = await page.evaluate(() => window.localStorage.getItem('oc:sidebar:server'))
      expect(storedAfter).toBe(storedBefore)

      await sidebar.getByRole('button', { name: 'Usage', exact: true }).click()
      const reopened = page.getByRole('dialog', { name: 'Usage' })
      await expect(reopened).toBeVisible()
      await expect(reopened.getByText('OC Manager', { exact: true })).toBeVisible()
      await expect(reopened.getByText('All servers', { exact: true })).toHaveCount(0)
    })

    test('partial notice names the unavailable linked server', async ({ page }) => {
      const report = requireAvailableReport(await getReport('range=24h&timezone=UTC'))
      const servers: UsageServerResult[] = [
        ...report.servers.filter((server) => server.serverId !== linkedServerId),
        {
          serverId: linkedServerId,
          name: LINKED_SERVER_NAME,
          status: 'unavailable',
          reason: 'unreachable',
          message: `${LINKED_SERVER_NAME} could not be reached.`,
        },
      ]
      await page.route(
        (url) => url.pathname === '/api/usage',
        async (route) => {
          if (route.request().method() !== 'GET') {
            await route.continue()
            return
          }
          await route.fulfill({ json: { ...report, servers } })
        },
      )

      await page.goto('/')
      const sidebar = page.locator('aside[aria-label="Sidebar"]')
      await sidebar.getByRole('button', { name: 'Usage', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Usage' })
      await expect(dialog).toBeVisible()
      const notice = dialog.getByRole('status')
      await expect(notice).toBeVisible()
      await expect(notice).toContainText('Totals are partial.')
      await expect(notice).toContainText(LINKED_SERVER_NAME)
      await expect(notice).toContainText(`${LINKED_SERVER_NAME} could not be reached.`)
    })

    test('session tool panel shows usage details with the model name', async ({ page }) => {
      const breakdownResponse = await api.get(`/api/usage/sessions/${mockRepo.sessionId}/breakdown`)
      expect(breakdownResponse.status()).toBe(200)
      const breakdown = SessionUsageBreakdownResponseSchema.parse(await breakdownResponse.json())
      if (breakdown.status !== 'available') throw new Error('Session usage breakdown unavailable')
      const model = breakdown.providers
        .flatMap((provider) => provider.models)
        .find((candidate) => candidate.steps >= 1)
      if (!model) throw new Error('Missing session usage model')

      await page.goto(`/repos/${mockRepo.id}/sessions/${mockRepo.sessionId}`)
      const tools = page.getByRole('navigation', { name: 'Tools' })
      await expect(tools).toBeVisible()
      await tools.getByRole('button', { name: 'Session usage', exact: true }).click()
      await expect.poll(() => new URL(page.url()).searchParams.get('panel')).toBe('usage')
      const panel = page.getByRole('complementary', { name: 'Session usage' })
      await expect(panel).toBeVisible()
      await expect(panel.getByRole('button', { name: 'Details', exact: true })).toBeVisible()
      await panel.getByRole('button', { name: 'Details', exact: true }).click()
      const details = panel.getByRole('region', { name: 'Session usage details' })
      await expect(details).toBeVisible()
      await expect(details).toContainText(model.name)
      await expect(details).toContainText('Models')
      await expect(details).toContainText('Steps')
    })

    for (const theme of THEMES) {
      test(`usage surfaces pass color-contrast and target-size in ${theme} theme`, async ({ page }) => {
        await useManagerTheme(page, theme)
        await usePartialUsageReport(page)
        await page.goto('/')
        await expectManagerTheme(page, theme === 'dark')

        const sidebar = page.locator('aside[aria-label="Sidebar"]')
        await sidebar.getByRole('button', { name: 'Usage', exact: true }).click()
        const dialog = page.getByRole('dialog', { name: 'Usage' })
        await expect(dialog).toBeVisible()
        await expect(dialog.getByRole('heading', { name: 'Totals' })).toBeVisible()
        await expect(dialog.getByRole('status')).toBeVisible()
        await runSurfaceAxe(page, '[role="dialog"]:has([role="radiogroup"])')
        await runSurfaceAxe(page, '[role="status"]')

        await dialog.getByRole('button', { name: 'Filter usage', exact: true }).click()
        await expect(page.locator('[data-usage-server-list]')).toBeVisible()
        await runSurfaceAxe(page, '[role="dialog"]:has([data-usage-server-list])')
        await page.keyboard.press('Escape')
        await expect(page.locator('[data-usage-server-list]')).toHaveCount(0)
        await dialog.getByRole('button', { name: 'Close', exact: true }).click()
        await expect(dialog).toBeHidden()

        await page.goto(`/repos/${mockRepo.id}/sessions/${mockRepo.sessionId}`)
        const tools = page.getByRole('navigation', { name: 'Tools' })
        await expect(tools).toBeVisible()
        await tools.getByRole('button', { name: 'Session usage', exact: true }).click()
        const panel = page.locator('aside[aria-label="Session usage"]')
        await expect(panel).toBeVisible()
        await expect(panel.getByRole('button', { name: 'Details', exact: true })).toBeVisible()
        await runSurfaceAxe(page, 'aside[aria-label="Session usage"]')
      })
    }
  })

  test.describe('phone usage surfaces', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

    test('drawer opens the usage dialog and its filter sheet', async ({ page }) => {
      await page.goto('/')
      await expect(page.getByTestId('new-session-draft')).toBeVisible()
      await page.getByRole('button', { name: 'Open sessions' }).click()
      const drawer = page.getByRole('dialog', { name: 'Sessions' })
      await expect(drawer).toBeVisible()
      await drawer.getByRole('button', { name: 'Usage', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Usage' })
      await expect(dialog).toBeVisible()

      await dialog.getByRole('button', { name: 'Filter usage', exact: true }).click()
      const filterSheet = page.getByRole('dialog', { name: 'Filter usage' })
      await expect(filterSheet).toBeVisible()
      const serverList = filterSheet.locator('[data-usage-server-list]')
      await expect(serverList.getByRole('button', { name: 'All servers', exact: true })).toBeVisible()
      await expect(serverList.getByRole('button', { name: 'OC Manager', exact: true })).toBeVisible()
      await expect(serverList.getByRole('button', { name: LINKED_SERVER_NAME, exact: true })).toBeVisible()

      await filterSheet.getByRole('button', { name: 'Close', exact: true }).click()
      await expect(filterSheet).toBeHidden()
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: 'Close', exact: true }).click()
      await expect(dialog).toBeHidden()
    })

    test('session details cost row opens the session usage sheet', async ({ page }) => {
      await page.goto(`/repos/${mockRepo.id}/sessions/${mockRepo.sessionId}`)
      const detailsTrigger = page.getByRole('button', { name: /^Session details:/ })
      await expect(detailsTrigger).toBeVisible()
      await detailsTrigger.click()
      const detailsSheet = page.getByRole('dialog', { name: 'Session details' })
      await expect(detailsSheet).toBeVisible()
      const costRow = detailsSheet.getByRole('button', { name: /^Session usage, cost / })
      await expect(costRow).toBeVisible()
      await costRow.click()
      const usageSheet = page.getByRole('dialog', { name: 'Session usage' })
      await expect(usageSheet).toBeVisible()
      await expect(detailsSheet).toBeHidden()
      await expect(usageSheet.getByRole('button', { name: 'Details', exact: true })).toBeVisible()
    })
  })

  test.describe('narrow phone usage shell', () => {
    test.use({ viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true })

    test('drawer New Session button fits inside a 320px viewport', async ({ page }) => {
      await page.goto('/')
      await page.getByRole('button', { name: 'Open sessions' }).click()
      const drawer = page.getByRole('dialog', { name: 'Sessions' })
      await expect(drawer).toBeVisible()
      const button = drawer.getByRole('button', { name: 'New Session', exact: true })
      await expect(button).toBeVisible()
      const box = await button.boundingBox()
      expect(box).not.toBeNull()
      if (box === null) throw new Error('New Session button has no bounding box')
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(320)
      const fits = await button.evaluate((element) => element.scrollWidth <= element.clientWidth)
      expect(fits).toBe(true)
    })
  })

  test('reports linked server unavailable after it stops', async ({ request }) => {
    await stopLinkedServer()

    const allResponse = await request.get(`/api/usage?range=24h&timezone=UTC&serverId=${USAGE_ALL_SERVERS_ID}`)
    expect(allResponse.status()).toBe(200)
    const allReport = requireAvailableReport(UsageReportResponseSchema.parse(await allResponse.json()))
    expect(allReport.totals.steps).toBeGreaterThanOrEqual(1)
    const linkedEntry = allReport.servers.find((server) => server.serverId === linkedServerId)
    if (!linkedEntry) throw new Error('All-servers report missing linked server')
    expect(linkedEntry.name).toBe(LINKED_SERVER_NAME)
    expect(linkedEntry.status).toBe('unavailable')
    if (linkedEntry.status !== 'unavailable') throw new Error('Linked server should be unavailable')
    expect(linkedEntry.reason).toBe('unreachable')
    expect(linkedEntry.message).toContain(LINKED_SERVER_NAME)

    const linkedResponse = await request.get(
      `/api/usage?range=24h&timezone=UTC&serverId=${linkedServerId}`,
    )
    expect(linkedResponse.status()).toBe(200)
    const linkedReport = UsageReportResponseSchema.parse(await linkedResponse.json())
    expect(linkedReport.status).toBe('unavailable')
    if (linkedReport.status !== 'unavailable') throw new Error('Linked server report should be unavailable')
    const entry = linkedReport.servers.find((server) => server.serverId === linkedServerId)
    if (!entry) throw new Error('Linked report missing linked server entry')
    expect(entry.name).toBe(LINKED_SERVER_NAME)
    expect(entry.status).toBe('unavailable')
    if (entry.status !== 'unavailable') throw new Error('Linked server entry should be unavailable')
    expect(entry.reason).toBe('unreachable')
    expect(entry.message).toContain(LINKED_SERVER_NAME)
  })
})
