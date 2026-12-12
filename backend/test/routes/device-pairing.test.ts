import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from 'bun:sqlite'
import { Hono } from 'hono'
import {
  DEVICE_PAIRING_ERROR_CODES,
  DevicePairingAvailabilitySchema,
  DevicePairingLinksResponseSchema,
  PAIRING_CODE_INVALID_MESSAGE,
  RedeemDevicePairingCodeResponseSchema,
  buildManagerBrowserPairingLink,
  parseManagerAppLink,
  type DevicePairingAvailability,
  type DevicePairingLinksResponse,
} from '@opencode-manager/shared/schemas'

import { z } from 'zod'
import { createTestDatabase } from '../helpers/test-database'
import { expectLoggedMessage, expectNoSecretsLogged } from '../helpers/log-assertions'
import { CLOUDFLARE_HEADERS, CLOUDFLARE_SECRET_VALUES } from '../helpers/remote-access-headers'
import { writeEncryptedSecret } from '../../src/db/secrets'
import {
  RemoteAccessHeadersService,
  REMOTE_ACCESS_HEADERS_SECRET_KEY,
} from '../../src/services/remote-access-headers'
import { createDeviceConnectRoutes, createDevicePairingRoutes } from '../../src/routes/device-pairing'
import { createAuth, type AuthInstance } from '../../src/auth'
import { createAuthEnv } from '../helpers/auth-env'
import { readJson } from '../helpers/read-json'

const CODE = 'pairing-code-0123456789abcdef'
const STATUS_ID = 'status-id-0123456789abcdef'
const EXPIRES_AT = new Date('2026-10-22T12:00:00.000Z')

const TRUSTED_ORIGINS = [
  'https://m.example.com',
  'http://192.168.1.20:5003',
  'http://203.0.113.5:5003',
  'http://localhost:5173',
]

const MISSING_ORIGIN_ERROR =
  'The request had no Origin header. Open the Manager at an address listed in AUTH_TRUSTED_ORIGINS to pair a device.'
const untrustedOriginError = (origin: string) =>
  `This address (${origin}) is not in AUTH_TRUSTED_ORIGINS. Add it and restart the Manager to pair a device.`
const LOOPBACK_ORIGIN_ERROR =
  'This page is open on localhost, which other devices cannot reach. Open the Manager at its public or LAN address to pair a device.'
const INSECURE_ORIGIN_ERROR =
  'Pairing needs HTTPS on a public address. Serve the Manager over HTTPS, or open it at a private network address.'
const LINKS_FAILED_ERROR = 'Failed to create device pairing links'

const SENSITIVE_VALUES = [CODE, ...CLOUDFLARE_SECRET_VALUES]

const COOKIE_HEADER = 'session=test-session'

const PairingErrorSchema = z.object({ error: z.string(), code: z.string() })
const ErrorResponseSchema = z.object({ error: z.string() })
const PairingStatusSchema = z.object({ active: z.boolean() })

const createMintPairingCode = () =>
  vi.fn<(headers: Headers) => Promise<{ code: string; expiresAt: Date; id: string }>>(async () => ({
    code: CODE,
    expiresAt: EXPIRES_AT,
    id: STATUS_ID,
  }))

const createGetPairingCodeStatus = () =>
  vi.fn<(headers: Headers, id: string) => Promise<{ active: boolean }>>(async () => ({ active: true }))

async function readLinksBody(response: Response): Promise<DevicePairingLinksResponse> {
  return DevicePairingLinksResponseSchema.parse(await response.json())
}

async function readAvailabilityBody(response: Response): Promise<DevicePairingAvailability> {
  return DevicePairingAvailabilitySchema.parse(await response.json())
}

describe('device pairing link routes', () => {
  let db: Database
  let remoteAccessHeaders: RemoteAccessHeadersService
  let mintPairingCode: ReturnType<typeof createMintPairingCode>
  let getPairingCodeStatus: ReturnType<typeof createGetPairingCodeStatus>
  let allowPrivateNetwork: boolean
  let development: boolean
  let app: Hono

  beforeEach(() => {
    allowPrivateNetwork = false
    development = false
    db = createTestDatabase()
    remoteAccessHeaders = new RemoteAccessHeadersService(db)
    remoteAccessHeaders.replace({ headers: CLOUDFLARE_HEADERS })
    mintPairingCode = createMintPairingCode()
    getPairingCodeStatus = createGetPairingCodeStatus()
    app = new Hono()
    app.route(
      '/device-pairing',
      createDevicePairingRoutes({
        mintPairingCode,
        getPairingCodeStatus,
        remoteAccessHeaders,
        readAllowPrivateNetworkHttp: () => allowPrivateNetwork,
        resolveTrustedOrigins: () => TRUSTED_ORIGINS,
        isDevelopment: () => development,
      }),
    )
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  const postLinks = (origin?: string, body?: { name?: string }) => {
    const headers = new Headers({ 'content-type': 'application/json', cookie: COOKIE_HEADER })
    if (origin) headers.set('origin', origin)

    return app.request('/device-pairing/links', {
      method: 'POST',
      headers,
      body: JSON.stringify(body ?? {}),
    })
  }

  const getAvailability = (origin?: string) => {
    const path =
      origin === undefined
        ? '/device-pairing/availability'
        : `/device-pairing/availability?origin=${encodeURIComponent(origin)}`

    return app.request(path, { headers: { cookie: COOKIE_HEADER } })
  }

  it('rejects a request without an origin', async () => {
    const res = await postLinks()

    expect(res.status).toBe(400)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    await expect(res.json()).resolves.toEqual({
      error: MISSING_ORIGIN_ERROR,
      code: 'untrusted-origin',
    })
    expect(mintPairingCode).not.toHaveBeenCalled()
  })

  it('rejects an untrusted origin', async () => {
    const res = await postLinks('https://evil.example')

    expect(res.status).toBe(400)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const body = await readJson(res, PairingErrorSchema)
    expect(body.error).toBe(untrustedOriginError('https://evil.example'))
    expect(body.error).toContain('AUTH_TRUSTED_ORIGINS')
    expect(body.code).toBe('untrusted-origin')
    expect(mintPairingCode).not.toHaveBeenCalled()
  })

  it('rejects the null origin', async () => {
    const res = await postLinks('null')

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toEqual({
      error: untrustedOriginError('null'),
      code: 'untrusted-origin',
    })
    expect(mintPairingCode).not.toHaveBeenCalled()
  })

  it('builds links for a trusted https origin', async () => {
    const res = await postLinks('https://m.example.com')

    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const body = await readLinksBody(res)

    expect(parseManagerAppLink(body.appLink ?? '')).toEqual({
      kind: 'manager',
      name: 'm.example.com',
      baseUrl: 'https://m.example.com',
      code: CODE,
      headers: CLOUDFLARE_HEADERS,
    })
    expect(body.browserLink).toBe(buildManagerBrowserPairingLink('https://m.example.com', CODE))
    expect(body.headerNames).toEqual(['CF-Access-Client-Id', 'CF-Access-Client-Secret'])
    expect(body.warnings).toEqual([])
    expect(body.appLinkBlockedReason).toBeNull()
    expect(body.expiresAt).toBe(EXPIRES_AT.toISOString())
    expect(body.statusId).toBe(STATUS_ID)

    expect(mintPairingCode).toHaveBeenCalledTimes(1)
    const forwardedHeaders = mintPairingCode.mock.calls[0]?.[0]
    expect(forwardedHeaders).toBeInstanceOf(Headers)
    expect(forwardedHeaders?.get('cookie')).toBe(COOKIE_HEADER)
  })

  it('uses the supplied device name in the app link', async () => {
    const res = await postLinks('https://m.example.com', { name: 'Office' })

    expect(res.status).toBe(200)
    const body = await readLinksBody(res)

    expect(parseManagerAppLink(body.appLink ?? '')?.name).toBe('Office')
  })

  it('blocks a private network http origin when the toggle is off', async () => {
    const res = await postLinks('http://192.168.1.20:5003')

    expect(res.status).toBe(200)
    const body = await readLinksBody(res)

    expect(body.appLink).toBeNull()
    expect(body.appLinkBlockedReason).toBe('insecure-origin')
    expect(body.warnings).toEqual(['plain-http'])
    expect(body.browserLink).toBe(buildManagerBrowserPairingLink('http://192.168.1.20:5003', CODE))
  })

  it('allows a private network http origin when the toggle is on', async () => {
    allowPrivateNetwork = true

    const res = await postLinks('http://192.168.1.20:5003')

    expect(res.status).toBe(200)
    const body = await readLinksBody(res)

    expect(parseManagerAppLink(body.appLink ?? '')?.baseUrl).toBe('http://192.168.1.20:5003')
    expect(body.warnings).toEqual(['plain-http'])
  })

  it('blocks a public http origin even when the toggle is on', async () => {
    allowPrivateNetwork = true

    const res = await postLinks('http://203.0.113.5:5003')

    expect(res.status).toBe(400)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    await expect(res.json()).resolves.toEqual({
      error: INSECURE_ORIGIN_ERROR,
      code: 'insecure-origin',
    })
    expect(mintPairingCode).not.toHaveBeenCalled()
  })

  it('blocks a loopback origin outside development', async () => {
    allowPrivateNetwork = true
    development = false

    const res = await postLinks('http://localhost:5173')

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toEqual({
      error: LOOPBACK_ORIGIN_ERROR,
      code: 'loopback',
    })
    expect(mintPairingCode).not.toHaveBeenCalled()
  })

  it('allows a loopback origin in development', async () => {
    allowPrivateNetwork = true
    development = true

    const res = await postLinks('http://localhost:5173')

    expect(res.status).toBe(200)
    const body = await readLinksBody(res)

    expect(parseManagerAppLink(body.appLink ?? '')?.baseUrl).toBe('http://localhost:5173')
    expect(body.warnings).toEqual(['plain-http', 'loopback'])
  })

  it('reports unreadable stored headers', async () => {
    writeEncryptedSecret(
      db,
      REMOTE_ACCESS_HEADERS_SECRET_KEY,
      JSON.stringify([{ name: 'Cookie', value: 'stolen' }]),
    )

    const res = await postLinks('https://m.example.com')

    expect(res.status).toBe(200)
    const body = await readLinksBody(res)

    expect(body.headerNames).toEqual([])
    expect(body.warnings).toContain('headers-unreadable')
    expect(parseManagerAppLink(body.appLink ?? '')?.headers).toEqual([])
  })

  it('fails without logging pairing secrets', async () => {
    await postLinks('https://m.example.com')
    mintPairingCode.mockRejectedValueOnce(new Error('mint failed'))

    const res = await postLinks('https://m.example.com')

    expect(res.status).toBe(500)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    await expect(res.json()).resolves.toEqual({ error: LINKS_FAILED_ERROR })

    expectLoggedMessage(LINKS_FAILED_ERROR, 'error')
    expectNoSecretsLogged(SENSITIVE_VALUES)
  })

  describe('GET status', () => {
    it('reports the pairing code status without caching', async () => {
      const res = await app.request(`/device-pairing/status/${STATUS_ID}`, {
        headers: { cookie: COOKIE_HEADER },
      })

      expect(res.status).toBe(200)
      expect(res.headers.get('Cache-Control')).toBe('no-store')
      await expect(readJson(res, PairingStatusSchema)).resolves.toEqual({ active: true })
      expect(getPairingCodeStatus).toHaveBeenCalledWith(expect.any(Headers), STATUS_ID)
    })

    it('returns the status payload provided by the dependency', async () => {
      getPairingCodeStatus.mockResolvedValueOnce({ active: false })

      const res = await app.request(`/device-pairing/status/${STATUS_ID}`)

      expect(res.status).toBe(200)
      await expect(readJson(res, PairingStatusSchema)).resolves.toEqual({ active: false })
    })

    it('rejects an invalid pairing id', async () => {
      const res = await app.request('/device-pairing/status/too-short')

      expect(res.status).toBe(400)
      expect(res.headers.get('Cache-Control')).toBe('no-store')
      const body = await readJson(res, ErrorResponseSchema)
      expect(body.error).toContain('pairing id')
      expect(getPairingCodeStatus).not.toHaveBeenCalled()
    })

    it('returns 404 when status lookups are unavailable', async () => {
      const withoutStatus = new Hono()
      withoutStatus.route(
        '/device-pairing',
        createDevicePairingRoutes({
          mintPairingCode,
          remoteAccessHeaders,
          readAllowPrivateNetworkHttp: () => allowPrivateNetwork,
          resolveTrustedOrigins: () => TRUSTED_ORIGINS,
          isDevelopment: () => development,
        }),
      )

      const res = await withoutStatus.request(`/device-pairing/status/${STATUS_ID}`)

      expect(res.status).toBe(404)
      expect(res.headers.get('Cache-Control')).toBe('no-store')
    })
  })

  describe('GET availability', () => {
    it('reports a trusted https origin as available without minting', async () => {
      const res = await getAvailability('https://m.example.com')

      expect(res.status).toBe(200)
      expect(res.headers.get('Cache-Control')).toBe('no-store')
      await expect(readAvailabilityBody(res)).resolves.toEqual({
        available: true,
        reason: null,
        message: null,
      })
      expect(mintPairingCode).not.toHaveBeenCalled()
    })

    it('reports an untrusted origin', async () => {
      const res = await getAvailability('https://evil.example')

      expect(res.status).toBe(200)
      await expect(readAvailabilityBody(res)).resolves.toEqual({
        available: false,
        reason: 'untrusted-origin',
        message: untrustedOriginError('https://evil.example'),
      })
      expect(mintPairingCode).not.toHaveBeenCalled()
    })

    it('reports a loopback origin outside development', async () => {
      development = false

      const res = await getAvailability('http://localhost:5173')

      expect(res.status).toBe(200)
      await expect(readAvailabilityBody(res)).resolves.toEqual({
        available: false,
        reason: 'loopback',
        message: LOOPBACK_ORIGIN_ERROR,
      })
      expect(mintPairingCode).not.toHaveBeenCalled()
    })

    it('reports a loopback origin in development as available', async () => {
      development = true

      const res = await getAvailability('http://localhost:5173')

      expect(res.status).toBe(200)
      await expect(readAvailabilityBody(res)).resolves.toEqual({
        available: true,
        reason: null,
        message: null,
      })
      expect(mintPairingCode).not.toHaveBeenCalled()
    })

    it('reports a public http origin as insecure', async () => {
      allowPrivateNetwork = true

      const res = await getAvailability('http://203.0.113.5:5003')

      expect(res.status).toBe(200)
      await expect(readAvailabilityBody(res)).resolves.toEqual({
        available: false,
        reason: 'insecure-origin',
        message: INSECURE_ORIGIN_ERROR,
      })
      expect(mintPairingCode).not.toHaveBeenCalled()
    })

    it('keeps a private network http origin available so the browser link can be shown', async () => {
      const res = await getAvailability('http://192.168.1.20:5003')

      expect(res.status).toBe(200)
      await expect(readAvailabilityBody(res)).resolves.toEqual({
        available: true,
        reason: null,
        message: null,
      })
      expect(mintPairingCode).not.toHaveBeenCalled()
    })

    it('normalises the supplied address to its origin', async () => {
      const res = await getAvailability('https://m.example.com/settings?tab=pairing')

      expect(res.status).toBe(200)
      await expect(readAvailabilityBody(res)).resolves.toEqual({
        available: true,
        reason: null,
        message: null,
      })
    })

    it('rejects a missing origin query parameter', async () => {
      const res = await getAvailability()

      expect(res.status).toBe(400)
      expect(res.headers.get('Cache-Control')).toBe('no-store')
      const body = await readJson(res, ErrorResponseSchema)
      expect(body.error).toContain('origin query parameter')
      expect(mintPairingCode).not.toHaveBeenCalled()
    })

    it.each([
      ['garbage text', 'not a url'],
      ['a non-http scheme', 'ocm://link?v=2&kind=manager'],
      ['a scheme-relative address', '//m.example.com'],
    ])('rejects %s in the origin query parameter', async (_label, origin) => {
      const res = await getAvailability(origin)

      expect(res.status).toBe(400)
      const body = await readJson(res, ErrorResponseSchema)
      expect(body.error).toContain('absolute http or https URL')
      expect(mintPairingCode).not.toHaveBeenCalled()
    })
  })
})

describe('createDeviceConnectRoutes', () => {
  const ORIGIN = 'http://localhost:5173'

  let db: Database
  let auth: AuthInstance
  let app: Hono

  function cookieHeaders(response: Response): Headers {
    return new Headers({
      cookie: response.headers
        .getSetCookie()
        .map((cookie) => cookie.split(';')[0])
        .join('; '),
    })
  }

  async function signUp(): Promise<{ headers: Headers; userId: string }> {
    const response = await auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({ email: 'creator@example.com', password: 'test-password', name: 'Creator' }),
      }),
    )
    expect(response.status).toBe(200)
    const headers = cookieHeaders(response)
    const session = await auth.api.getSession({ headers })
    if (!session) throw new Error('expected a signed-in session')
    return { headers, userId: session.user.id }
  }

  function connectUrl(code: string): string {
    return `${ORIGIN}/auth/connect/${encodeURIComponent(code)}`
  }

  function redeemRequest(code: string): Request {
    return new Request(`${ORIGIN}/api/auth/device-pairing/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ code }),
    })
  }

  beforeEach(() => {
    db = createTestDatabase()
    auth = createAuth(db, createAuthEnv())
    app = new Hono()
    app.route(
      '/auth/connect',
      createDeviceConnectRoutes({
        getSession: (headers) => auth.api.getSession({ headers }),
        redeemPairingCode: ({ code, deviceName, headers }) =>
          auth.api.redeemDevicePairingCode({
            headers,
            body: deviceName ? { code, deviceName } : { code },
            asResponse: true,
          }),
      }),
    )
  })

  afterEach(() => {
    db.close()
  })

  it('redeems a code for a browser and redirects home with a session cookie', async () => {
    const { headers, userId } = await signUp()
    const { code } = await auth.api.createDevicePairingCode({ headers })

    const res = await app.request(connectUrl(code), {
      headers: { accept: 'text/html', 'user-agent': 'Mozilla/5.0 (iPhone) Version/17 Safari/604.1', origin: ORIGIN },
    })

    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    expect(res.headers.getSetCookie().length).toBeGreaterThan(0)

    const session = await auth.api.getSession({ headers: cookieHeaders(res) })
    expect(session?.user.id).toBe(userId)
  })

  it('redirects a signed-in browser home without consuming the code', async () => {
    const { headers } = await signUp()
    const { code, id } = await auth.api.createDevicePairingCode({ headers })

    const res = await app.request(connectUrl(code), {
      headers: { accept: 'text/html', cookie: headers.get('cookie') ?? '' },
    })

    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/')
    await expect(auth.api.getDevicePairingCodeStatus({ headers, body: { id } })).resolves.toEqual({ active: true })

    const redemption = await auth.handler(redeemRequest(code))
    expect(redemption.status).toBe(200)
  })

  it('redirects to the pairing error page for an invalid code', async () => {
    const res = await app.request(`${ORIGIN}/auth/connect/too-short`, {
      headers: { accept: 'text/html' },
    })

    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/pair?error=invalid')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
  })

  it('redirects to the pairing error page for an expired code', async () => {
    const { headers } = await signUp()
    const { code } = await auth.api.createDevicePairingCode({ headers })
    db.prepare('UPDATE verification SET expiresAt = ?').run(Date.now() - 1000)

    const res = await app.request(connectUrl(code), {
      headers: { accept: 'text/html' },
    })

    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/pair?error=invalid')
  })

  it('redirects to the pairing error page for a reused code', async () => {
    const { headers } = await signUp()
    const { code } = await auth.api.createDevicePairingCode({ headers })
    expect((await auth.handler(redeemRequest(code))).status).toBe(200)

    const res = await app.request(connectUrl(code), {
      headers: { accept: 'text/html' },
    })

    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('/pair?error=invalid')
  })

  it('redeems a code for a JSON client and returns the user', async () => {
    const { headers, userId } = await signUp()
    const { code } = await auth.api.createDevicePairingCode({ headers })

    const res = await app.request(connectUrl(code), {
      headers: { accept: 'application/json', 'user-agent': 'TestPhone/1.0', origin: ORIGIN },
    })

    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    const body = await readJson(res, RedeemDevicePairingCodeResponseSchema)
    expect(body.user.id).toBe(userId)
    expect(body.user.email).toBe('creator@example.com')

    const session = await auth.api.getSession({ headers: cookieHeaders(res) })
    expect(session?.user.id).toBe(userId)
  })

  it('returns 401 for an unusable code on a JSON client', async () => {
    const res = await app.request(`${ORIGIN}/auth/connect/too-short`, {
      headers: { accept: 'application/json' },
    })

    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({
      error: PAIRING_CODE_INVALID_MESSAGE,
      code: DEVICE_PAIRING_ERROR_CODES.PAIRING_CODE_INVALID,
    })
  })

  it('returns 401 for an expired code on a JSON client', async () => {
    const { headers } = await signUp()
    const { code } = await auth.api.createDevicePairingCode({ headers })
    db.prepare('UPDATE verification SET expiresAt = ?').run(Date.now() - 1000)

    const res = await app.request(connectUrl(code), {
      headers: { accept: 'application/json' },
    })

    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({
      error: PAIRING_CODE_INVALID_MESSAGE,
      code: DEVICE_PAIRING_ERROR_CODES.PAIRING_CODE_INVALID,
    })
  })
})
