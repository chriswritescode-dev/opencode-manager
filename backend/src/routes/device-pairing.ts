import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'
import { ENV, getTrustedOrigins } from '@opencode-manager/shared/config/env'
import {
  CreateDevicePairingLinksRequestSchema,
  DEVICE_PAIRING_ERROR_CODES,
  DeviceNameSchema,
  DevicePairingCodeSchema,
  PAIRING_CODE_INVALID_MESSAGE,
  RedeemDevicePairingCodeResponseSchema,
  type RedeemDevicePairingCodeResponse,
} from '@opencode-manager/shared/schemas'
import { describeUserAgent } from '@opencode-manager/shared/utils'
import { applyClientIpHeaders, resolveSocketIp } from '../auth/client-ip'
import {
  buildDevicePairingLinks,
  normalizeDevicePairingOrigin,
  resolveAppLinkPolicy,
  resolveDevicePairingAvailability,
} from '../services/device-pairing-links'
import type { RemoteAccessHeadersService } from '../services/remote-access-headers'
import { logger } from '../utils/logger'
import { parseJsonBody } from '../utils/route-helpers'

const LINKS_FAILED_MESSAGE = 'Failed to create device pairing links'
const MISSING_ORIGIN_QUERY_MESSAGE =
  'Add an origin query parameter, for example ?origin=https://manager.example.com.'
const INVALID_ORIGIN_QUERY_MESSAGE =
  'The origin query parameter must be an absolute http or https URL.'
const INVALID_STATUS_ID_MESSAGE = 'The pairing id is invalid'
const PAIRING_STATUS_UNAVAILABLE_MESSAGE = 'Device pairing status is not available'
const PAIRING_STATUS_ID_PATTERN = /^[A-Za-z0-9_-]{16,128}$/

const noStore: MiddlewareHandler = async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store')
}

interface DevicePairingRouteDeps {
  mintPairingCode(headers: Headers): Promise<{ code: string; expiresAt: Date | string; id?: string }>
  getPairingCodeStatus?(headers: Headers, id: string): Promise<{ active: boolean }>
  remoteAccessHeaders: RemoteAccessHeadersService
  readAllowPrivateNetworkHttp(): boolean
  resolveTrustedOrigins?: () => string[]
  isDevelopment?: () => boolean
}

type DeviceConnectSession = { user: { id: string } }

interface DeviceConnectRouteDeps {
  getSession(headers: Headers): Promise<DeviceConnectSession | null>
  redeemPairingCode(input: { code: string; deviceName?: string; headers: Headers }): Promise<Response>
}

function invalidPairingCodeResponse(c: Context, acceptsHtml: boolean) {
  return acceptsHtml
    ? c.redirect('/pair?error=invalid', 302)
    : c.json(
        {
          error: PAIRING_CODE_INVALID_MESSAGE,
          code: DEVICE_PAIRING_ERROR_CODES.PAIRING_CODE_INVALID,
        },
        401,
      )
}

function resolveConnectDeviceName(c: Context): string {
  const requested = c.req.query('deviceName')
  const parsed = requested ? DeviceNameSchema.safeParse(requested) : null
  if (parsed?.success) return parsed.data
  return describeUserAgent(c.req.header('user-agent') ?? '')
}

export function createDeviceConnectRoutes(deps: DeviceConnectRouteDeps) {
  const app = new Hono()

  app.get('/:code', async (c) => {
    c.header('Cache-Control', 'no-store')
    c.header('Referrer-Policy', 'no-referrer')

    const acceptsHtml = c.req.header('accept')?.includes('text/html') === true
    const code = DevicePairingCodeSchema.safeParse(c.req.param('code'))
    if (!code.success) return invalidPairingCodeResponse(c, acceptsHtml)

    if (acceptsHtml) {
      let session: DeviceConnectSession | null = null
      try {
        session = await deps.getSession(c.req.raw.headers)
      } catch {
        session = null
      }
      if (session) return c.redirect('/', 302)
    }

    const deviceName = resolveConnectDeviceName(c)
    const headers = applyClientIpHeaders(new Headers(c.req.raw.headers), resolveSocketIp(c))

    let response: Response
    try {
      response = await deps.redeemPairingCode({ code: code.data, deviceName, headers })
    } catch {
      response = new Response(null, { status: 400 })
    }

    if (!response.ok) return invalidPairingCodeResponse(c, acceptsHtml)

    let user: RedeemDevicePairingCodeResponse['user'] | null = null
    if (!acceptsHtml) {
      const body = RedeemDevicePairingCodeResponseSchema.safeParse(await response.json())
      if (!body.success) return invalidPairingCodeResponse(c, acceptsHtml)
      user = body.data.user
    }

    for (const cookie of response.headers.getSetCookie()) {
      c.header('Set-Cookie', cookie, { append: true })
    }

    if (acceptsHtml) return c.redirect('/', 302)

    return c.json({ user }, 200)
  })

  return app
}

export function createDevicePairingRoutes(deps: DevicePairingRouteDeps) {
  const app = new Hono()
  const resolveTrustedOrigins = deps.resolveTrustedOrigins ?? getTrustedOrigins
  const isDevelopment = deps.isDevelopment ?? (() => ENV.SERVER.NODE_ENV === 'development')

  app.use('/links', noStore)
  app.use('/availability', noStore)
  app.use('/status/:id', noStore)

  app.get('/availability', (c) => {
    const requestedOrigin = c.req.query('origin')
    if (!requestedOrigin) return c.json({ error: MISSING_ORIGIN_QUERY_MESSAGE }, 400)

    const origin = normalizeDevicePairingOrigin(requestedOrigin)
    if (!origin) return c.json({ error: INVALID_ORIGIN_QUERY_MESSAGE }, 400)

    const { available, reason, message } = resolveDevicePairingAvailability(origin, {
      trustedOrigins: resolveTrustedOrigins(),
      isDevelopment: isDevelopment(),
    })

    return c.json({ available, reason, message })
  })

  app.get('/status/:id', async (c) => {
    const id = c.req.param('id')
    if (!PAIRING_STATUS_ID_PATTERN.test(id)) {
      return c.json({ error: INVALID_STATUS_ID_MESSAGE }, 400)
    }
    if (!deps.getPairingCodeStatus) {
      return c.json({ error: PAIRING_STATUS_UNAVAILABLE_MESSAGE }, 404)
    }
    return c.json(await deps.getPairingCodeStatus(c.req.raw.headers, id))
  })

  app.post('/links', async (c) => {
    const body = await parseJsonBody(c, CreateDevicePairingLinksRequestSchema, { allowEmpty: true })
    if (!body.ok) return body.response

    const availability = resolveDevicePairingAvailability(c.req.header('origin'), {
      trustedOrigins: resolveTrustedOrigins(),
      isDevelopment: isDevelopment(),
    })
    if (!availability.available) {
      return c.json({ error: availability.message, code: availability.reason }, 400)
    }

    try {
      const originUrl = availability.originUrl
      const policy = resolveAppLinkPolicy(originUrl, {
        allowPrivateNetworkHttp: deps.readAllowPrivateNetworkHttp(),
      })
      const stored = deps.remoteAccessHeaders.read()
      const minted = await deps.mintPairingCode(c.req.raw.headers)

      return c.json(
        buildDevicePairingLinks({
          origin: originUrl,
          name: body.data.name ?? originUrl.hostname,
          code: minted.code,
          expiresAt: new Date(minted.expiresAt),
          headers: stored.headers,
          headersUnreadable: stored.unreadable,
          policy,
          statusId: minted.id,
        }),
      )
    } catch (error) {
      logger.error(LINKS_FAILED_MESSAGE, error instanceof Error ? error.message : 'unknown')
      return c.json({ error: LINKS_FAILED_MESSAGE }, 500)
    }
  })

  return app
}
