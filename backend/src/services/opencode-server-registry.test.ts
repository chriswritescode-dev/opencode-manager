import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Database } from 'bun:sqlite'
import { z } from 'zod'
import { CreateOpenCodeServerRequestSchema, type OpenCodeServer } from '@opencode-manager/shared/schemas'
import type { JsonValue } from '@opencode-manager/shared/utils'
import { selectRow } from '../db/rows'
import { decryptSecret } from '../utils/crypto'
import { logger } from '../utils/logger'
import {
  OpenCodeServerCredentialsRequiredError,
  OpenCodeServerError,
  OpenCodeServerNotFoundError,
  OpenCodeServerPairingError,
  OpenCodeServerRegistry,
  type OpenCodeServerChange,
} from './opencode-server-registry'
import { FetchOpenCodeClient, type OpenCodeClient } from './opencode/client'
import { createTestDatabase } from '../../test/helpers/test-database'
import { createStubOpenCodeClient } from '../../test/helpers/stub-opencode-client'
import { createFetchStub, type FetchStub } from '../../test/helpers/fetch-stub'

const DAY_MS = 24 * 60 * 60 * 1000
const SecretValueRowSchema = z.object({ value: z.string() })

function jsonResponse(body: JsonValue, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function readStoredSecret(db: Database, serverId: string): { value: string } | null {
  return selectRow(db, SecretValueRowSchema, 'SELECT value FROM app_secrets WHERE key = ?', `opencode_server:${serverId}:password`)
}

function pairingToken(expiresAtMs: number): string {
  return `${Math.floor(expiresAtMs / 1000)}.${'a'.repeat(43)}`
}

async function captureServerError(promise: Promise<unknown>): Promise<OpenCodeServerError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof OpenCodeServerError) return error
    throw error
  }
  throw new Error('Expected the promise to reject with an OpenCodeServerError')
}

describe('OpenCodeServerRegistry', () => {
  let db: Database
  let localClient: OpenCodeClient
  let fetchFn: FetchStub
  let registry: OpenCodeServerRegistry

  type CreateInput = Parameters<OpenCodeServerRegistry['create']>[0]

  function createServer(overrides: Partial<CreateInput> = {}): Promise<OpenCodeServer> {
    return registry.create({
      name: 'Studio',
      baseUrl: 'https://studio.example.com',
      username: 'opencode',
      enabled: true,
      ...overrides,
    })
  }

  beforeEach(() => {
    db = createTestDatabase()
    localClient = createStubOpenCodeClient()
    fetchFn = createFetchStub(async () => jsonResponse({}))
    registry = new OpenCodeServerRegistry(db, localClient, fetchFn)
  })

  describe('create', () => {
    it('creates a server with a normalized base URL and an encrypted password', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com/',
        password: 'super-secret',
      })

      expect(server.id).toMatch(/^srv_[A-Za-z0-9_-]+$/)
      expect(server.baseUrl).toBe('https://studio.example.com')
      expect(server.username).toBe('opencode')
      expect(server.enabled).toBe(true)
      expect(server.hasPassword).toBe(true)
      expect(registry.list()).toHaveLength(1)

      const stored = readStoredSecret(db, server.id)
      expect(stored?.value).not.toBe('super-secret')
      expect(decryptSecret(stored!.value)).toBe('super-secret')
      expect(fetchFn).not.toHaveBeenCalled()
    })

    it('creates a server without a password when none is provided', async () => {
      const server = await createServer({ name: 'Open', baseUrl: 'http://localhost:4096' })

      expect(server.hasPassword).toBe(false)
      expect(readStoredSecret(db, server.id)).toBeNull()
    })

    it('redeems a native pairing link and preserves a custom username', async () => {
      fetchFn.mockResolvedValueOnce(jsonResponse({ token: 'session-token' }))

      const server = await createServer({
        name: 'Tunnel',
        baseUrl: 'https://abc.def.opentunnel.xyz/',
        username: 'alice',
        pairing: { connectCode: 'AbC_12-x' },
      })

      expect(server.username).toBe('alice')
      expect(server.hasPassword).toBe(true)
      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe('session-token')

      const [url, init] = fetchFn.mock.calls[0]!
      expect(url).toBe('https://abc.def.opentunnel.xyz/auth/connect/AbC_12-x')
      expect(init?.method).toBeUndefined()
      expect(new Headers(init?.headers).get('accept')).toBe('application/json')
    })

    it('defaults the username to opencode when pairing without one', async () => {
      fetchFn.mockResolvedValueOnce(jsonResponse({ token: 'session-token' }))

      const request = CreateOpenCodeServerRequestSchema.parse({
        name: 'Tunnel',
        baseUrl: 'https://abc.def.opentunnel.xyz',
        pairing: { connectCode: 'AbC_12-x' },
      })
      const server = await registry.create(request)

      expect(server.username).toBe('opencode')
      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe('session-token')
    })

    it('fails with a pairing error when the native pairing endpoint rejects the code', async () => {
      fetchFn.mockResolvedValueOnce(new Response(null, { status: 401 }))

      const error = await captureServerError(createServer({
        name: 'Tunnel',
        baseUrl: 'https://abc.def.opentunnel.xyz',
        pairing: { connectCode: 'AbC_12-x' },
      }))

      expect(error).toBeInstanceOf(OpenCodeServerPairingError)
      expect(error.status).toBe(502)
      expect(registry.list()).toEqual([])
    })

    it('fails with a pairing error when the native pairing response has no token', async () => {
      fetchFn.mockResolvedValueOnce(jsonResponse({ token: '' }))

      const error = await captureServerError(createServer({
        name: 'Tunnel',
        baseUrl: 'https://abc.def.opentunnel.xyz',
        pairing: { connectCode: 'AbC_12-x' },
      }))

      expect(error).toBeInstanceOf(OpenCodeServerPairingError)
      expect(registry.list()).toEqual([])
    })

    it('fails with a pairing error when the native pairing endpoint is unreachable', async () => {
      fetchFn.mockRejectedValueOnce(new Error('connect ECONNREFUSED'))

      const error = await captureServerError(createServer({
        name: 'Tunnel',
        baseUrl: 'https://abc.def.opentunnel.xyz',
        pairing: { connectCode: 'AbC_12-x' },
      }))

      expect(error).toBeInstanceOf(OpenCodeServerPairingError)
      expect(error.message).toBe('Could not reach the pairing endpoint')
    })

    it('races pairing candidates and saves the first reachable URL', async () => {
      const unreachable = 'https://lan.example.com'
      const tunnel = 'https://tunnel.example.com'

      fetchFn.mockImplementation(async (url) => {
        const target = String(url)
        if (target === `${tunnel}/auth/connect/AbC_12-x`) return jsonResponse({ token: 'session-token' })
        if (target === `${unreachable}/auth/connect/AbC_12-x`) throw new Error('connect ECONNREFUSED')
        return new Response(null, { status: 503 })
      })

      const server = await createServer({
        name: 'Tunnel',
        baseUrl: unreachable,
        pairing: { connectCode: 'AbC_12-x', candidateUrls: [unreachable, tunnel] },
      })

      expect(server.baseUrl).toBe(tunnel)
      expect(server.username).toBe('opencode')
      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe('session-token')
    })

    it('keeps the preferred URL when it answers the info probe with the redeemed token', async () => {
      const preferred = 'https://preferred.example.com'
      const alternate = 'https://alternate.example.com'

      fetchFn.mockImplementation(async (url, init) => {
        const target = String(url)
        if (target === `${alternate}/auth/connect/AbC_12-x`) return jsonResponse({ token: 'session-token' })
        if (target === `${preferred}/auth/connect/AbC_12-x`) {
          await new Promise((resolve) => setTimeout(resolve, 20))
          return new Response(null, { status: 503 })
        }
        if (target === `${preferred}/api/info`) {
          expect(new Headers(init?.headers).get('authorization')).toBe(
            `Basic ${btoa('alice:session-token')}`,
          )
          return jsonResponse({ version: '2.5.1' })
        }
        return new Response(null, { status: 503 })
      })

      const server = await createServer({
        name: 'Tunnel',
        baseUrl: preferred,
        username: 'alice',
        pairing: { connectCode: 'AbC_12-x', candidateUrls: [alternate] },
      })

      expect(server.baseUrl).toBe(preferred)
      expect(server.username).toBe('alice')
      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe('session-token')
    })

    it('reports an expired pairing link when every candidate rejects the code', async () => {
      fetchFn.mockResolvedValue(new Response(null, { status: 401 }))

      const error = await captureServerError(createServer({
        name: 'Tunnel',
        baseUrl: 'https://preferred.example.com',
        pairing: { connectCode: 'AbC_12-x', candidateUrls: ['https://alternate.example.com'] },
      }))

      expect(error).toBeInstanceOf(OpenCodeServerPairingError)
      expect(error.message).toBe('Pairing link expired or already used')
      expect(registry.list()).toEqual([])
    })

    it('reports an alternate rejection when the primary pairing URL is unreachable', async () => {
      fetchFn.mockImplementation(async (url) => {
        const target = String(url)
        if (target === 'https://alternate.example.com/auth/connect/AbC_12-x') {
          return new Response(null, { status: 401 })
        }
        throw new Error('connect ECONNREFUSED')
      })

      const error = await captureServerError(createServer({
        name: 'Tunnel',
        baseUrl: 'https://preferred.example.com',
        pairing: { connectCode: 'AbC_12-x', candidateUrls: ['https://alternate.example.com'] },
      }))

      expect(error).toBeInstanceOf(OpenCodeServerPairingError)
      expect(error.message).toBe(
        'Could not reach the primary pairing URL, and an alternate URL rejected the pairing code',
      )
      expect(registry.list()).toEqual([])
    })

    it('reports an expired pairing link when the primary URL rejects the code and the alternate is unreachable', async () => {
      fetchFn.mockImplementation(async (url) => {
        const target = String(url)
        if (target === 'https://preferred.example.com/auth/connect/AbC_12-x') {
          return new Response(null, { status: 401 })
        }
        throw new Error('connect ECONNREFUSED')
      })

      const error = await captureServerError(createServer({
        name: 'Tunnel',
        baseUrl: 'https://preferred.example.com',
        pairing: { connectCode: 'AbC_12-x', candidateUrls: ['https://alternate.example.com'] },
      }))

      expect(error).toBeInstanceOf(OpenCodeServerPairingError)
      expect(error.message).toBe('Pairing link expired or already used')
      expect(registry.list()).toEqual([])
    })
  })

  describe('update', () => {
    it('updates fields and clears the password when null is sent', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })

      const updated = await registry.update(server.id, { name: 'Renamed', password: null })

      expect(updated.name).toBe('Renamed')
      expect(updated.hasPassword).toBe(false)
      expect(readStoredSecret(db, server.id)).toBeNull()
    })

    it('replaces the password when a new one is sent', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })

      await registry.update(server.id, { password: 'next-secret' })

      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe('next-secret')
    })

    it('throws a not-found error for an unknown server', async () => {
      await expect(registry.update('srv_missing', { name: 'Renamed' })).rejects.toBeInstanceOf(
        OpenCodeServerNotFoundError,
      )
    })

    it('rejects an origin change that would reuse the stored password', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })

      const error = await captureServerError(registry.update(server.id, { baseUrl: 'https://other-host.example.com' }))

      expect(error).toBeInstanceOf(OpenCodeServerCredentialsRequiredError)
      expect(error.status).toBe(400)
      expect(error.message).toBe(
        'Changing the server address requires re-entering the password or pairing again',
      )
      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe('super-secret')
      expect(registry.get(server.id)?.baseUrl).toBe('https://studio.example.com')
    })

    it('allows a path change on the same origin without new credentials', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })

      const updated = await registry.update(server.id, { baseUrl: 'https://studio.example.com/opencode/' })

      expect(updated.baseUrl).toBe('https://studio.example.com/opencode')
      expect(updated.hasPassword).toBe(true)
      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe('super-secret')
    })

    it('allows an origin change with a new password', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })

      const updated = await registry.update(server.id, {
        baseUrl: 'https://other-host.example.com',
        password: 'next-secret',
      })

      expect(updated.baseUrl).toBe('https://other-host.example.com')
      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe('next-secret')
    })

    it('allows an origin change with an explicit password clear', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })

      const updated = await registry.update(server.id, {
        baseUrl: 'https://other-host.example.com',
        password: null,
      })

      expect(updated.baseUrl).toBe('https://other-host.example.com')
      expect(updated.hasPassword).toBe(false)
      expect(readStoredSecret(db, server.id)).toBeNull()
    })

    it('allows an origin change when the server has no stored password', async () => {
      const server = await createServer({ name: 'Open', baseUrl: 'https://studio.example.com' })

      const updated = await registry.update(server.id, { baseUrl: 'https://other-host.example.com' })

      expect(updated.baseUrl).toBe('https://other-host.example.com')
      expect(updated.hasPassword).toBe(false)
    })

    it('allows an origin change with pairing credentials', async () => {
      fetchFn.mockResolvedValueOnce(jsonResponse({ token: 'paired-pass' }))
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })

      const updated = await registry.update(server.id, {
        baseUrl: 'https://other-host.example.com',
        pairing: { connectCode: 'AbC_12-x' },
      })

      expect(updated.baseUrl).toBe('https://other-host.example.com')
      expect(updated.username).toBe('opencode')
      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe('paired-pass')
      expect(fetchFn.mock.calls[0]?.[0]).toBe('https://other-host.example.com/auth/connect/AbC_12-x')
    })

    it('preserves an existing custom username when pairing without a username', async () => {
      fetchFn.mockResolvedValueOnce(jsonResponse({ token: 'paired-pass' }))
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        username: 'alice',
        password: 'super-secret',
      })

      const updated = await registry.update(server.id, { pairing: { connectCode: 'AbC_12-x' } })

      expect(updated.username).toBe('alice')
      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe('paired-pass')
    })

    it('updates the username when pairing with a new username', async () => {
      fetchFn.mockResolvedValueOnce(jsonResponse({ token: 'paired-pass' }))
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        username: 'alice',
        password: 'super-secret',
      })

      const updated = await registry.update(server.id, {
        username: 'bob',
        pairing: { connectCode: 'AbC_12-x' },
      })

      expect(updated.username).toBe('bob')
      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe('paired-pass')
    })

    it('redeems a native pairing link against the stored base URL', async () => {
      fetchFn.mockResolvedValueOnce(jsonResponse({ token: 'session-token' }))
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })

      const updated = await registry.update(server.id, { pairing: { connectCode: 'abc' } })

      expect(updated.username).toBe('opencode')
      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe('session-token')
      expect(fetchFn.mock.calls[0]?.[0]).toBe('https://studio.example.com/auth/connect/abc')
    })

    it('re-pairs an existing server across candidate URLs and replaces the stored token', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })

      fetchFn.mockImplementation(async (url) => {
        const target = String(url)
        if (target === 'https://other-host.example.com/auth/connect/new-code') {
          return jsonResponse({ token: 'paired-token' })
        }
        if (target === 'https://fallback.example.com/auth/connect/new-code') {
          return new Response(null, { status: 401 })
        }
        return new Response(null, { status: 503 })
      })

      const updated = await registry.update(server.id, {
        baseUrl: 'https://other-host.example.com',
        pairing: { connectCode: 'new-code', candidateUrls: ['https://fallback.example.com'] },
      })

      expect(updated.baseUrl).toBe('https://other-host.example.com')
      expect(updated.username).toBe('opencode')
      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe('paired-token')
    })
  })

  describe('delete', () => {
    it('removes the server row and its stored password', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })

      registry.delete(server.id)

      expect(registry.get(server.id)).toBeNull()
      expect(readStoredSecret(db, server.id)).toBeNull()
      expect(() => registry.delete(server.id)).toThrow(OpenCodeServerNotFoundError)
    })
  })

  describe('getClient', () => {
    it('returns the local client for the local server id', async () => {
      expect(registry.getClient('local')).toBe(localClient)
    })

    it('caches remote clients and invalidates the cache on update', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })

      const first = registry.getClient(server.id)
      expect(first).toBeInstanceOf(FetchOpenCodeClient)
      expect(registry.getClient(server.id)).toBe(first)

      await registry.update(server.id, { name: 'Renamed' })

      const second = registry.getClient(server.id)
      expect(second).toBeInstanceOf(FetchOpenCodeClient)
      expect(second).not.toBe(first)
    })

    it('sends stored basic auth without the local default directory header', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })

      await registry.getClient(server.id).forwardRaw(
        new Request('http://localhost:5003/api/opencode/api/info'),
      )

      const headers = new Headers(fetchFn.mock.calls[0]?.[1]?.headers)
      expect(headers.get('authorization')).toBe(`Basic ${btoa('opencode:super-secret')}`)
      expect(headers.get('x-opencode-directory')).toBeNull()
    })

    it('throws a not-found error for unknown and disabled servers', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })
      await registry.update(server.id, { enabled: false })

      expect(() => registry.getClient('srv_missing')).toThrow(OpenCodeServerNotFoundError)
      expect(() => registry.getClient(server.id)).toThrow(OpenCodeServerNotFoundError)
    })
  })

  describe('getConnection', () => {
    it('returns the remote base URL and authorization header', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com/',
        username: 'alice',
        password: 'super-secret',
      })

      expect(registry.getConnection(server.id)).toEqual({
        baseUrl: 'https://studio.example.com',
        authorization: `Basic ${btoa('alice:super-secret')}`,
      })
    })

    it('rejects the local server id', async () => {
      expect(() => registry.getConnection('local')).toThrow(OpenCodeServerError)
    })
  })

  describe('test', () => {
    it('reports a supported version', async () => {
      fetchFn.mockResolvedValueOnce(jsonResponse({ version: '2.4.2' }))

      const result = await registry.test({
        baseUrl: 'https://studio.example.com/',
        username: 'alice',
        password: 'super-secret',
      })

      expect(result).toEqual({ ok: true, version: '2.4.2', versionSupported: true, error: null })
      expect(fetchFn.mock.calls[0]?.[0]).toBe('https://studio.example.com/api/info')
      const headers = new Headers(fetchFn.mock.calls[0]?.[1]?.headers)
      expect(headers.get('authorization')).toBe(`Basic ${btoa('alice:super-secret')}`)
    })

    it('reports an unsupported version', async () => {
      fetchFn.mockResolvedValueOnce(jsonResponse({ version: '1.4.0' }))

      const result = await registry.test({ baseUrl: 'https://studio.example.com', username: 'opencode' })

      expect(result).toEqual({ ok: true, version: '1.4.0', versionSupported: false, error: null })
    })

    it('uses stored credentials for a server id', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        username: 'alice',
        password: 'super-secret',
      })
      fetchFn.mockResolvedValueOnce(jsonResponse({ version: '2.4.2' }))

      const result = await registry.test({ serverId: server.id })

      expect(result.ok).toBe(true)
      const headers = new Headers(fetchFn.mock.calls[0]?.[1]?.headers)
      expect(headers.get('authorization')).toBe(`Basic ${btoa('alice:super-secret')}`)
    })

    it('reuses the stored password for a draft on the same origin', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })
      fetchFn.mockResolvedValueOnce(jsonResponse({ version: '2.4.2' }))

      const result = await registry.test({
        baseUrl: 'https://studio.example.com/opencode',
        username: 'alice',
        serverId: server.id,
      })

      expect(result.ok).toBe(true)
      expect(fetchFn.mock.calls[0]?.[0]).toBe('https://studio.example.com/opencode/api/info')
      const headers = new Headers(fetchFn.mock.calls[0]?.[1]?.headers)
      expect(headers.get('authorization')).toBe(`Basic ${btoa('alice:super-secret')}`)
    })

    it('does not send the stored password to a draft on a different origin', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })
      fetchFn.mockResolvedValueOnce(jsonResponse({ version: '2.4.2' }))

      const result = await registry.test({
        baseUrl: 'https://relocated.example.com',
        username: 'alice',
        serverId: server.id,
      })

      expect(result.ok).toBe(true)
      expect(fetchFn.mock.calls[0]?.[0]).toBe('https://relocated.example.com/api/info')
      const headers = new Headers(fetchFn.mock.calls[0]?.[1]?.headers)
      expect(headers.get('authorization')).toBeNull()
    })

    it('prefers an explicit draft password over the stored one', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })
      fetchFn.mockResolvedValueOnce(jsonResponse({ version: '2.4.2' }))

      await registry.test({
        baseUrl: 'https://studio.example.com',
        username: 'alice',
        password: 'draft-secret',
        serverId: server.id,
      })

      const headers = new Headers(fetchFn.mock.calls[0]?.[1]?.headers)
      expect(headers.get('authorization')).toBe(`Basic ${btoa('alice:draft-secret')}`)
    })

    it('throws a not-found error for an unknown server id on a draft', async () => {
      await expect(
        registry.test({
          baseUrl: 'https://studio.example.com',
          username: 'opencode',
          serverId: 'srv_missing',
        }),
      ).rejects.toBeInstanceOf(OpenCodeServerNotFoundError)
      expect(fetchFn).not.toHaveBeenCalled()
    })

    it('reports a failed request without throwing', async () => {
      fetchFn.mockResolvedValueOnce(new Response(null, { status: 500 }))

      const result = await registry.test({ baseUrl: 'https://studio.example.com', username: 'opencode' })

      expect(result.ok).toBe(false)
      expect(result.version).toBeNull()
      expect(result.error).toContain('500')
    })

    it('reports an unreachable server without throwing', async () => {
      fetchFn.mockRejectedValueOnce(new Error('connect ECONNREFUSED'))

      const result = await registry.test({ baseUrl: 'https://studio.example.com', username: 'opencode' })

      expect(result).toEqual({
        ok: false,
        version: null,
        versionSupported: false,
        error: 'Could not reach the OpenCode server',
      })
    })

    it('throws a not-found error for an unknown server id', async () => {
      await expect(registry.test({ serverId: 'srv_missing' })).rejects.toBeInstanceOf(OpenCodeServerNotFoundError)
    })
  })

  describe('renewExpiringPairingTokens', () => {
    const renewedToken = pairingToken(Date.now() + 30 * DAY_MS)

    it('renews a pairing token that expires within seven days', async () => {
      const originalToken = pairingToken(Date.now() + 3 * DAY_MS)
      const server = await createServer({
        name: 'Tunnel',
        baseUrl: 'https://studio.example.com',
        password: originalToken,
      })

      const requests: Array<{ url: string; init: RequestInit | undefined }> = []
      fetchFn.mockImplementation(async (url, init) => {
        requests.push({ url: String(url), init })
        if (String(url).endsWith('/api/pair')) return jsonResponse({ code: 'renew-code', expires_in: 300 })
        return jsonResponse({ token: renewedToken })
      })

      await registry.renewExpiringPairingTokens()

      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe(renewedToken)
      expect(requests.map((request) => request.url)).toEqual([
        'https://studio.example.com/api/pair',
        'https://studio.example.com/auth/connect/renew-code',
      ])
      expect(requests[0]!.init?.method).toBe('POST')
      expect(new Headers(requests[0]!.init?.headers).get('authorization')).toBe(
        `Basic ${btoa(`opencode:${originalToken}`)}`,
      )
    })

    it('sends the stored custom username when renewing a pairing token', async () => {
      const originalToken = pairingToken(Date.now() + 3 * DAY_MS)
      const server = await createServer({
        name: 'Tunnel',
        baseUrl: 'https://studio.example.com',
        username: 'alice',
        password: originalToken,
      })

      const requests: Array<{ url: string; init: RequestInit | undefined }> = []
      fetchFn.mockImplementation(async (url, init) => {
        requests.push({ url: String(url), init })
        if (String(url).endsWith('/api/pair')) return jsonResponse({ code: 'renew-code', expires_in: 300 })
        return jsonResponse({ token: renewedToken })
      })

      await registry.renewExpiringPairingTokens()

      expect(requests[0]?.url).toBe('https://studio.example.com/api/pair')
      expect(new Headers(requests[0]!.init?.headers).get('authorization')).toBe(
        `Basic ${btoa(`alice:${originalToken}`)}`,
      )
      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe(renewedToken)
      expect(registry.get(server.id)?.username).toBe('alice')
    })

    it('leaves a token that expires beyond the renewal window unchanged', async () => {
      const originalToken = pairingToken(Date.now() + 20 * DAY_MS)
      const server = await createServer({
        name: 'Tunnel',
        baseUrl: 'https://studio.example.com',
        password: originalToken,
      })

      await registry.renewExpiringPairingTokens()

      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe(originalToken)
      expect(fetchFn).not.toHaveBeenCalled()
    })

    it('never renews a plain password', async () => {
      const server = await createServer({
        name: 'Studio',
        baseUrl: 'https://studio.example.com',
        password: 'super-secret',
      })

      await registry.renewExpiringPairingTokens()

      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe('super-secret')
      expect(fetchFn).not.toHaveBeenCalled()
    })

    it('skips disabled servers', async () => {
      const originalToken = pairingToken(Date.now() + 3 * DAY_MS)
      const server = await createServer({
        name: 'Tunnel',
        baseUrl: 'https://studio.example.com',
        password: originalToken,
      })
      await registry.update(server.id, { enabled: false })

      await registry.renewExpiringPairingTokens()

      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe(originalToken)
      expect(fetchFn).not.toHaveBeenCalled()
    })

    it('does not overwrite a password changed while the renewal request is in flight', async () => {
      const originalToken = pairingToken(Date.now() + 3 * DAY_MS)
      const server = await createServer({
        name: 'Tunnel',
        baseUrl: 'https://studio.example.com',
        password: originalToken,
      })

      fetchFn.mockImplementation(async (url) => {
        if (String(url).endsWith('/api/pair')) return jsonResponse({ code: 'renew-code', expires_in: 300 })
        await registry.update(server.id, { password: 'changed-while-renewing' })
        return jsonResponse({ token: renewedToken })
      })

      await registry.renewExpiringPairingTokens()

      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe('changed-while-renewing')
    })

    it('renews an already-expired pairing token when the server still accepts it', async () => {
      const originalToken = pairingToken(Date.now() - DAY_MS)
      const server = await createServer({
        name: 'Tunnel',
        baseUrl: 'https://studio.example.com',
        password: originalToken,
      })

      fetchFn.mockImplementation(async (url) => {
        if (String(url).endsWith('/api/pair')) return jsonResponse({ code: 'renew-code', expires_in: 300 })
        return jsonResponse({ token: renewedToken })
      })

      await registry.renewExpiringPairingTokens()

      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe(renewedToken)
      expect(fetchFn.mock.calls.map((call) => String(call[0]))).toEqual([
        'https://studio.example.com/api/pair',
        'https://studio.example.com/auth/connect/renew-code',
      ])
    })

    it('warns and keeps an expired token that the server refuses to renew', async () => {
      const originalToken = pairingToken(Date.now() - DAY_MS)
      const server = await createServer({
        name: 'Tunnel',
        baseUrl: 'https://studio.example.com',
        password: originalToken,
      })
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
      fetchFn.mockResolvedValue(new Response(null, { status: 401 }))

      await registry.renewExpiringPairingTokens()

      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe(originalToken)
      expect(fetchFn.mock.calls.map((call) => String(call[0]))).toEqual(['https://studio.example.com/api/pair'])
      expect(warn).toHaveBeenCalledWith(
        `The pairing token for OpenCode server ${server.id} has expired and could not be renewed; pair the server again`,
      )
      warn.mockRestore()
    })

    it('keeps the current token and does not throw when renewal fails', async () => {
      const originalToken = pairingToken(Date.now() + 3 * DAY_MS)
      const server = await createServer({
        name: 'Tunnel',
        baseUrl: 'https://studio.example.com',
        password: originalToken,
      })
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
      fetchFn.mockResolvedValue(new Response(null, { status: 500 }))

      await expect(registry.renewExpiringPairingTokens()).resolves.toBeUndefined()

      expect(decryptSecret(readStoredSecret(db, server.id)!.value)).toBe(originalToken)
      expect(fetchFn.mock.calls.map((call) => call[0])).toEqual(['https://studio.example.com/api/pair'])
      expect(warn).toHaveBeenCalled()
      warn.mockRestore()
    })
  })

  describe('onChange', () => {
    it('emits upserted and deleted changes and unsubscribes', async () => {
      const changes: OpenCodeServerChange[] = []
      const unsubscribe = registry.onChange((change) => changes.push(change))

      const server = await createServer({ name: 'Studio', baseUrl: 'https://studio.example.com' })
      registry.delete(server.id)
      unsubscribe()
      await createServer({ name: 'Other', baseUrl: 'https://other.example.com' })

      expect(changes).toEqual([
        { type: 'upserted', serverId: server.id },
        { type: 'deleted', serverId: server.id },
      ])
    })
  })
})
