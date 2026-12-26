import { Hono } from 'hono'
import { AssistantNotificationRequestSchema } from '@opencode-manager/shared/schemas'
import type { NotificationService } from '../../services/notification'
import { TokenBucketRateLimiter } from '../../utils/rate-limit'
import { parseJsonBody } from '../../utils/route-helpers'

export type NotificationRoutesService = Pick<NotificationService, 'getScheduleRunReportUrl' | 'isConfigured' | 'sendToUser'>

export function createInternalNotificationRoutes(notificationService: NotificationRoutesService) {
  const app = new Hono()
  const limiter = new TokenBucketRateLimiter({ capacity: 10, refillPerMs: 60_000 })

  app.post('/send', async (c) => {
    if (!notificationService.isConfigured()) {
      return c.json({ error: 'Push notifications are not configured (missing VAPID env)' }, 503)
    }

    const token = (c.req.header('authorization') ?? '').slice('Bearer '.length)
    const limit = limiter.tryConsume(token || 'anon')
    if (!limit.allowed) {
      c.header('Retry-After', String(Math.ceil(limit.retryAfterMs / 1000)))
      return c.json({ error: 'Rate limit exceeded' }, 429)
    }

    const parsed = await parseJsonBody(c, AssistantNotificationRequestSchema, { invalidBodyMessage: 'Invalid request body' })
    if (!parsed.ok) return parsed.response

    const userId = c.req.query('userId') ?? 'default'

    const payload = {
      title: parsed.data.title,
      body: parsed.data.body,
      tag: parsed.data.tag ?? `assistant-${Date.now()}`,
      timestamp: Date.now(),
      data: {
        eventType: 'assistant.message',
        url: notificationService.getScheduleRunReportUrl(parsed.data.sessionId) ?? parsed.data.url ?? '/',
        priority: parsed.data.priority,
      },
    }

    const stats = await notificationService.sendToUser(userId, payload)
    return c.json({
      delivered: stats.delivered,
      expired: stats.expired,
      failed: stats.failed,
      noSubscriptions: stats.total === 0,
    })
  })

  return app
}
