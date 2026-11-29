import type { Database } from 'bun:sqlite'
import { z } from 'zod'
import {
  CreateOpenCodeServerRequestSchema,
  LOCAL_OPENCODE_SERVER_ID,
  OPENCODE_SERVER_USERNAME,
  TestOpenCodeServerRequestSchema,
  UpdateOpenCodeServerRequestSchema,
  type OpenCodeServer,
  type OpenCodeServerTestResult,
} from '@opencode-manager/shared/schemas'
import { buildOpenCodeBasicAuth, isSupportedOpenCodeVersion } from '@opencode-manager/shared/opencode'
import { haveSameUrlOrigin, trimUrlTrailingSlashes } from '@opencode-manager/shared/utils'
import {
  deleteOpenCodeServer,
  getOpenCodeServer,
  insertOpenCodeServer,
  listOpenCodeServers,
  readOpenCodeServerPassword,
  updateOpenCodeServer,
} from '../db/opencode-servers'
import { logger } from '../utils/logger'
import { ServiceError } from '../utils/service-error'
import { FetchOpenCodeClient, type OpenCodeClient } from './opencode/client'

const PAIRING_TIMEOUT_MS = 10_000
const TEST_TIMEOUT_MS = 5_000
const TOKEN_RENEWAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
const PAIRING_TOKEN_PATTERN = /^(\d+)\.([A-Za-z0-9_-]+)$/

const ConnectPairingPayloadSchema = z.object({
  token: z.string().min(1),
})

const PairCodePayloadSchema = z.object({
  code: z.string().min(1).max(256),
})

function pairingTokenExpiryMs(token: string): number | null {
  const match = PAIRING_TOKEN_PATTERN.exec(token)
  if (!match) return null
  return Number(match[1]) * 1000
}

type CreateServerInput = z.output<typeof CreateOpenCodeServerRequestSchema>
type UpdateServerInput = z.output<typeof UpdateOpenCodeServerRequestSchema>
type TestServerInput = z.output<typeof TestOpenCodeServerRequestSchema>
type TestServerSource = TestServerInput | { serverId: string }

interface TestTarget {
  baseUrl: string
  username: string
  password: string | null
}

export interface OpenCodeServerChange {
  type: 'upserted' | 'deleted'
  serverId: string
}

export interface OpenCodeServerConnection {
  baseUrl: string
  authorization: string | null
}

export type OpenCodeServerChangeListener = (change: OpenCodeServerChange) => void

export class OpenCodeServerError extends ServiceError {}

export class OpenCodeServerNotFoundError extends OpenCodeServerError {
  constructor(serverId: string, reason: 'unknown' | 'disabled' = 'unknown') {
    super(
      reason === 'disabled' ? `OpenCode server is disabled: ${serverId}` : `OpenCode server not found: ${serverId}`,
      404,
    )
    this.name = 'OpenCodeServerNotFoundError'
  }
}

export class OpenCodeServerPairingError extends OpenCodeServerError {
  constructor(message: string) {
    super(message, 502)
    this.name = 'OpenCodeServerPairingError'
  }
}

export class OpenCodeServerCredentialsRequiredError extends OpenCodeServerError {
  constructor() {
    super('Changing the server address requires re-entering the password or pairing again', 400)
    this.name = 'OpenCodeServerCredentialsRequiredError'
  }
}

function reusesStoredPasswordOnNewOrigin(server: OpenCodeServer, request: UpdateServerInput): boolean {
  if (request.baseUrl === undefined) return false
  if (!server.hasPassword) return false
  if (request.pairing) return false
  if (request.password !== undefined) return false
  return !haveSameUrlOrigin(server.baseUrl, request.baseUrl)
}

const serverVersionBodySchema = z.object({ version: z.string().optional() })

export class OpenCodeServerRegistry {
  private readonly clients = new Map<string, OpenCodeClient>()
  private readonly listeners = new Set<OpenCodeServerChangeListener>()

  constructor(
    private readonly db: Database,
    private readonly localClient: OpenCodeClient,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  list(): OpenCodeServer[] {
    return listOpenCodeServers(this.db)
  }

  get(serverId: string): OpenCodeServer | null {
    return getOpenCodeServer(this.db, serverId)
  }

  async create(request: CreateServerInput): Promise<OpenCodeServer> {
    const pairing = request.pairing ? await this.redeemPairing(request.pairing.connectCode, request.baseUrl) : null

    const server = insertOpenCodeServer(this.db, {
      name: request.name,
      baseUrl: request.baseUrl,
      username: pairing?.username ?? request.username,
      enabled: request.enabled,
      password: pairing?.password ?? request.password ?? null,
    })

    this.emit({ type: 'upserted', serverId: server.id })
    return server
  }

  async update(serverId: string, request: UpdateServerInput): Promise<OpenCodeServer> {
    const existing = this.requireServer(serverId)
    if (reusesStoredPasswordOnNewOrigin(existing, request)) {
      throw new OpenCodeServerCredentialsRequiredError()
    }

    const pairing = request.pairing
      ? await this.redeemPairing(request.pairing.connectCode, request.baseUrl ?? existing.baseUrl)
      : null

    const server = updateOpenCodeServer(this.db, serverId, {
      name: request.name,
      baseUrl: request.baseUrl,
      username: pairing?.username ?? request.username,
      enabled: request.enabled,
      password: pairing?.password ?? request.password,
    })
    if (!server) throw new OpenCodeServerNotFoundError(serverId)

    this.invalidateClient(serverId)
    this.emit({ type: 'upserted', serverId })
    return server
  }

  delete(serverId: string): void {
    if (!deleteOpenCodeServer(this.db, serverId)) {
      throw new OpenCodeServerNotFoundError(serverId)
    }

    this.invalidateClient(serverId)
    this.emit({ type: 'deleted', serverId })
  }

  getClient(serverId: string): OpenCodeClient {
    if (serverId === LOCAL_OPENCODE_SERVER_ID) return this.localClient

    const cached = this.clients.get(serverId)
    if (cached) return cached

    const connection = this.getConnection(serverId)
    const client = new FetchOpenCodeClient({
      baseUrl: connection.baseUrl,
      basicAuth: connection.authorization,
      defaultDirectory: false,
      fetchFn: this.fetchFn,
    })

    this.clients.set(serverId, client)
    return client
  }

  getConnection(serverId: string): OpenCodeServerConnection {
    if (serverId === LOCAL_OPENCODE_SERVER_ID) {
      throw new OpenCodeServerError('The local OpenCode server has no remote connection', 400)
    }

    const server = this.requireServer(serverId)
    if (!server.enabled) throw new OpenCodeServerNotFoundError(serverId, 'disabled')

    const password = readOpenCodeServerPassword(this.db, serverId)
    return {
      baseUrl: server.baseUrl,
      authorization: password === null ? null : buildOpenCodeBasicAuth(password, server.username),
    }
  }

  async test(input: TestServerSource): Promise<OpenCodeServerTestResult> {
    const target = this.resolveTestTarget(input)
    const headers = new Headers({ Accept: 'application/json' })
    if (target.password !== null) {
      headers.set('Authorization', buildOpenCodeBasicAuth(target.password, target.username))
    }

    let response: Response
    try {
      response = await this.fetchFn(`${target.baseUrl}/api/info`, {
        headers,
        signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
      })
    } catch {
      return {
        ok: false,
        version: null,
        versionSupported: false,
        error: 'Could not reach the OpenCode server',
      }
    }

    if (!response.ok) {
      return {
        ok: false,
        version: null,
        versionSupported: false,
        error: `OpenCode server responded with status ${response.status}`,
      }
    }

    const version = await this.readServerVersion(response)
    if (version === null) {
      return {
        ok: false,
        version: null,
        versionSupported: false,
        error: 'OpenCode server returned an invalid response',
      }
    }

    return {
      ok: true,
      version,
      versionSupported: isSupportedOpenCodeVersion(version),
      error: null,
    }
  }

  onChange(listener: OpenCodeServerChangeListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private resolveTestTarget(input: TestServerSource): TestTarget {
    if (!('baseUrl' in input)) {
      const server = this.requireServer(input.serverId)
      return {
        baseUrl: server.baseUrl,
        username: server.username,
        password: readOpenCodeServerPassword(this.db, input.serverId),
      }
    }

    const baseUrl = trimUrlTrailingSlashes(input.baseUrl)
    if (input.password !== undefined || input.serverId === undefined) {
      return {
        baseUrl,
        username: input.username,
        password: input.password ?? null,
      }
    }

    const server = this.requireServer(input.serverId)
    return {
      baseUrl,
      username: input.username,
      password: haveSameUrlOrigin(server.baseUrl, baseUrl)
        ? readOpenCodeServerPassword(this.db, input.serverId)
        : null,
    }
  }

  private async readServerVersion(response: Response): Promise<string | null> {
    try {
      const body = serverVersionBodySchema.safeParse(await response.json())
      if (!body.success) return null
      const version = body.data.version
      return version !== undefined && version.length > 0 ? version : null
    } catch {
      return null
    }
  }

  async renewExpiringPairingTokens(): Promise<void> {
    let servers: OpenCodeServer[]
    try {
      servers = this.list()
    } catch (error) {
      logger.warn(`Failed to list OpenCode servers for pairing token renewal: ${String(error)}`)
      return
    }

    for (const server of servers) {
      if (server.id === LOCAL_OPENCODE_SERVER_ID || !server.enabled) continue
      await this.renewPairingToken(server.id)
    }
  }

  private async renewPairingToken(serverId: string): Promise<void> {
    try {
      const server = this.requireServer(serverId)
      const token = readOpenCodeServerPassword(this.db, serverId)
      if (token === null) return

      const expiry = pairingTokenExpiryMs(token)
      if (expiry === null) return

      const remaining = expiry - Date.now()
      if (remaining <= 0) {
        logger.warn(`The pairing token for OpenCode server ${serverId} has expired; pair the server again`)
        return
      }
      if (remaining > TOKEN_RENEWAL_WINDOW_MS) return

      const renewed = await this.pairWithToken(server.baseUrl, token)
      const current = this.get(serverId)
      if (
        current === null ||
        current.baseUrl !== server.baseUrl ||
        readOpenCodeServerPassword(this.db, serverId) !== token
      ) {
        return
      }

      updateOpenCodeServer(this.db, serverId, { password: renewed })
      this.invalidateClient(serverId)
    } catch (error) {
      logger.warn(`Failed to renew the pairing token for OpenCode server ${serverId}: ${String(error)}`)
    }
  }

  private async pairWithToken(baseUrl: string, token: string): Promise<string> {
    let response: Response
    try {
      response = await this.fetchFn(`${trimUrlTrailingSlashes(baseUrl)}/api/pair`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: buildOpenCodeBasicAuth(token, OPENCODE_SERVER_USERNAME),
        },
        signal: AbortSignal.timeout(PAIRING_TIMEOUT_MS),
      })
    } catch {
      throw new OpenCodeServerPairingError('Could not reach the pairing endpoint')
    }

    if (!response.ok) {
      throw new OpenCodeServerPairingError(`Pairing was rejected with status ${response.status}`)
    }

    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      throw new OpenCodeServerPairingError('Pairing returned an invalid response')
    }

    const parsed = PairCodePayloadSchema.safeParse(payload)
    if (!parsed.success) {
      throw new OpenCodeServerPairingError('Pairing returned an invalid response')
    }

    const pairing = await this.redeemPairing(parsed.data.code, baseUrl)
    return pairing.password
  }

  private async redeemPairing(
    connectCode: string,
    baseUrl: string,
  ): Promise<{ username: string; password: string }> {
    let response: Response
    try {
      response = await this.fetchFn(
        `${trimUrlTrailingSlashes(baseUrl)}/auth/connect/${encodeURIComponent(connectCode)}`,
        {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(PAIRING_TIMEOUT_MS),
        },
      )
    } catch {
      throw new OpenCodeServerPairingError('Could not reach the pairing endpoint')
    }

    if (response.status !== 200) {
      throw new OpenCodeServerPairingError(`Pairing was rejected with status ${response.status}`)
    }

    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      throw new OpenCodeServerPairingError('Pairing returned an invalid response')
    }

    const parsed = ConnectPairingPayloadSchema.safeParse(payload)
    if (!parsed.success) {
      throw new OpenCodeServerPairingError('Pairing returned an invalid response')
    }

    return { username: OPENCODE_SERVER_USERNAME, password: parsed.data.token }
  }

  private requireServer(serverId: string): OpenCodeServer {
    const server = getOpenCodeServer(this.db, serverId)
    if (!server) throw new OpenCodeServerNotFoundError(serverId)
    return server
  }

  private invalidateClient(serverId: string): void {
    this.clients.delete(serverId)
  }

  private emit(change: OpenCodeServerChange): void {
    for (const listener of this.listeners) {
      try {
        listener(change)
      } catch (error) {
        logger.error('OpenCode server change listener failed', error)
      }
    }
  }
}
