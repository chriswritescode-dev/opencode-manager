import type { Database } from 'bun:sqlite'
import { z } from 'zod'
import {
  CreateOpenCodeServerRequestSchema,
  LOCAL_OPENCODE_SERVER_ID,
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
const PREFERRED_URL_PROBE_TIMEOUT_MS = 2_000
const TEST_TIMEOUT_MS = 5_000
const TOKEN_RENEWAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
const PAIRING_TOKEN_PATTERN = /^(\d+)\.([A-Za-z0-9_-]+)$/

const ConnectPairingPayloadSchema = z.object({
  token: z.string().min(1),
})

const PairCodePayloadSchema = z.object({
  code: z.string().min(1).max(256),
})

interface PairingRedemption {
  password: string
  baseUrl: string
}

interface PairingRedemptionAttempt {
  token: string | null
  status: number | null
}

interface PairingRedemptionWinner {
  token: string
  baseUrl: string
}

function pairingTokenExpiryMs(token: string): number | null {
  const match = PAIRING_TOKEN_PATTERN.exec(token)
  if (!match) return null
  return Number(match[1]) * 1000
}

function buildPairingCandidateUrls(baseUrl: string, candidateUrls: string[]): string[] {
  const urls = [trimUrlTrailingSlashes(baseUrl)]
  for (const candidate of candidateUrls) {
    const normalized = trimUrlTrailingSlashes(candidate)
    if (!urls.includes(normalized)) urls.push(normalized)
  }
  return urls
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
    const pairing = request.pairing
      ? await this.redeemPairing(
          request.pairing.connectCode,
          buildPairingCandidateUrls(request.baseUrl, request.pairing.candidateUrls ?? []),
          request.username,
        )
      : null

    const server = insertOpenCodeServer(this.db, {
      name: request.name,
      baseUrl: pairing?.baseUrl ?? request.baseUrl,
      username: request.username,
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

    const pairingUsername = request.username ?? existing.username
    const pairing = request.pairing
      ? await this.redeemPairing(
          request.pairing.connectCode,
          buildPairingCandidateUrls(request.baseUrl ?? existing.baseUrl, request.pairing.candidateUrls ?? []),
          pairingUsername,
        )
      : null

    const server = updateOpenCodeServer(this.db, serverId, {
      name: request.name,
      baseUrl: pairing?.baseUrl ?? request.baseUrl,
      username: request.username,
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
      if (remaining > TOKEN_RENEWAL_WINDOW_MS) return

      let renewed: string
      try {
        renewed = await this.pairWithToken(server.baseUrl, token, server.username)
      } catch (error) {
        if (remaining <= 0) {
          logger.warn(
            `The pairing token for OpenCode server ${serverId} has expired and could not be renewed; pair the server again`,
          )
        } else {
          logger.warn(`Failed to renew the pairing token for OpenCode server ${serverId}: ${String(error)}`)
        }
        return
      }

      const current = this.get(serverId)
      if (
        current === null ||
        current.baseUrl !== server.baseUrl ||
        current.username !== server.username ||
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

  private async pairWithToken(baseUrl: string, token: string, username: string): Promise<string> {
    let response: Response
    try {
      response = await this.fetchFn(`${trimUrlTrailingSlashes(baseUrl)}/api/pair`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: buildOpenCodeBasicAuth(token, username),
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

    const pairing = await this.redeemPairing(parsed.data.code, [trimUrlTrailingSlashes(baseUrl)], username)
    return pairing.password
  }

  private async redeemPairing(
    connectCode: string,
    candidateUrls: string[],
    username: string,
  ): Promise<PairingRedemption> {
    const [primaryUrl] = candidateUrls
    if (primaryUrl === undefined) {
      throw new OpenCodeServerPairingError('Could not reach the pairing endpoint')
    }

    if (candidateUrls.length === 1) {
      const attempt = await this.requestPairingRedemption(connectCode, primaryUrl)
      if (attempt.status === null) {
        throw new OpenCodeServerPairingError('Could not reach the pairing endpoint')
      }
      if (attempt.status !== 200) {
        throw new OpenCodeServerPairingError(`Pairing was rejected with status ${attempt.status}`)
      }
      if (attempt.token === null) {
        throw new OpenCodeServerPairingError('Pairing returned an invalid response')
      }
      return { password: attempt.token, baseUrl: primaryUrl }
    }

    const attempts = new Map<string, PairingRedemptionAttempt>()
    let winner: PairingRedemptionWinner
    try {
      winner = await Promise.any(
        candidateUrls.map(async (url) => {
          const attempt = await this.requestPairingRedemption(connectCode, url)
          attempts.set(url, attempt)
          if (attempt.token !== null) return { token: attempt.token, baseUrl: url }
          throw new OpenCodeServerPairingError(`Pairing attempt against ${url} failed`)
        }),
      )
    } catch {
      const primaryAttempt = attempts.get(primaryUrl)
      const alternateUnauthorized = candidateUrls.slice(1).some((url) => attempts.get(url)?.status === 401)
      if (primaryAttempt?.status === 401) {
        throw new OpenCodeServerPairingError('Pairing link expired or already used')
      }
      if (primaryAttempt?.status === 200) {
        throw new OpenCodeServerPairingError('Pairing returned an invalid response')
      }
      if (primaryAttempt?.status !== undefined && primaryAttempt.status !== null) {
        throw new OpenCodeServerPairingError(`Pairing was rejected with status ${primaryAttempt.status}`)
      }
      if (alternateUnauthorized) {
        throw new OpenCodeServerPairingError(
          'Could not reach the primary pairing URL, and an alternate URL rejected the pairing code',
        )
      }
      throw new OpenCodeServerPairingError('Could not reach the pairing endpoint')
    }

    const preferredReachable =
      winner.baseUrl === primaryUrl || (await this.isPairingBaseUrlReachable(primaryUrl, winner.token, username))

    return {
      password: winner.token,
      baseUrl: preferredReachable ? primaryUrl : winner.baseUrl,
    }
  }

  private async requestPairingRedemption(connectCode: string, baseUrl: string): Promise<PairingRedemptionAttempt> {
    let response: Response
    try {
      response = await this.fetchFn(`${baseUrl}/auth/connect/${encodeURIComponent(connectCode)}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(PAIRING_TIMEOUT_MS),
      })
    } catch {
      return { token: null, status: null }
    }

    if (response.status !== 200) return { token: null, status: response.status }

    try {
      const parsed = ConnectPairingPayloadSchema.safeParse(await response.json())
      return { token: parsed.success ? parsed.data.token : null, status: response.status }
    } catch {
      return { token: null, status: response.status }
    }
  }

  private async isPairingBaseUrlReachable(baseUrl: string, token: string, username: string): Promise<boolean> {
    try {
      const response = await this.fetchFn(`${baseUrl}/api/info`, {
        headers: {
          Accept: 'application/json',
          Authorization: buildOpenCodeBasicAuth(token, username),
        },
        signal: AbortSignal.timeout(PREFERRED_URL_PROBE_TIMEOUT_MS),
      })
      return response.status === 200
    } catch {
      return false
    }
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
