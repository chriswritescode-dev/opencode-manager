import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { parseOpenCodeModelRef, type ModelRef } from '@opencode-manager/shared/opencode'
import {
  LOCAL_OPENCODE_SERVER_ID,
  USAGE_ALL_SERVERS_ID,
  UsageRangeSchema,
} from '@opencode-manager/shared/schemas'
import { OpenCodeServerError } from '../services/opencode-server-registry'
import type { UsageService } from '../services/usage/service'
import { handleOpenCodeError, handleServiceError } from '../utils/route-helpers'
import { ServiceError } from '../utils/service-error'

function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

const UsageQuerySchema = z.object({
  range: UsageRangeSchema,
  timezone: z.string().min(1).refine(isValidTimezone, { message: 'Invalid timezone' }),
  serverId: z.string().min(1).default(LOCAL_OPENCODE_SERVER_ID),
})

const SessionQuerySchema = z.object({
  serverId: z.string().min(1).default(LOCAL_OPENCODE_SERVER_ID),
})

function handleSessionUsageError(c: Context, cause: unknown, fallback: string) {
  if (cause instanceof ServiceError) {
    return handleServiceError(c, cause, fallback, ServiceError)
  }
  return handleOpenCodeError(c, cause, fallback, { unknownStatus: 502 })
}

export function createUsageRoutes(
  service: Pick<UsageService, 'getReport' | 'getSessionUsage' | 'getSessionUsageBreakdown'>,
): Hono {
  const app = new Hono()

  app.get('/', async (c) => {
    const parsed = UsageQuerySchema.safeParse({
      range: c.req.query('range'),
      timezone: c.req.query('timezone'),
      serverId: c.req.query('serverId'),
    })
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, 400)
    }

    const rawModels = c.req.queries('model') ?? []
    const models: ModelRef[] = []
    for (const raw of rawModels) {
      const model = parseOpenCodeModelRef(raw)
      if (model === undefined) {
        return c.json({ error: `Invalid model: ${raw}` }, 400)
      }
      models.push(model)
    }
    const providers = c.req.queries('provider') ?? []

    try {
      const report = await service.getReport({
        range: parsed.data.range,
        timezone: parsed.data.timezone,
        serverId: parsed.data.serverId,
        providers,
        models,
      })
      return c.json(report)
    } catch (cause) {
      if (cause instanceof OpenCodeServerError) {
        return handleServiceError(c, cause, 'Failed to load usage report', OpenCodeServerError)
      }
      return handleOpenCodeError(c, cause, 'Failed to load usage report', { unknownStatus: 502 })
    }
  })

  app.get('/sessions/:sessionId', async (c) => {
    const parsed = SessionQuerySchema.safeParse({ serverId: c.req.query('serverId') })
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, 400)
    }
    if (parsed.data.serverId === USAGE_ALL_SERVERS_ID) {
      return c.json({ error: 'A session belongs to one server' }, 400)
    }
    try {
      const usage = await service.getSessionUsage({
        serverId: parsed.data.serverId,
        sessionId: c.req.param('sessionId'),
      })
      return c.json(usage)
    } catch (cause) {
      return handleSessionUsageError(c, cause, 'Failed to load session usage')
    }
  })

  app.get('/sessions/:sessionId/breakdown', async (c) => {
    const parsed = SessionQuerySchema.safeParse({ serverId: c.req.query('serverId') })
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, 400)
    }
    if (parsed.data.serverId === USAGE_ALL_SERVERS_ID) {
      return c.json({ error: 'A session belongs to one server' }, 400)
    }
    try {
      const breakdown = await service.getSessionUsageBreakdown({
        serverId: parsed.data.serverId,
        sessionId: c.req.param('sessionId'),
      })
      return c.json(breakdown)
    } catch (cause) {
      return handleSessionUsageError(c, cause, 'Failed to load session usage breakdown')
    }
  })

  return app
}
