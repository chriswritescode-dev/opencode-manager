import { openCodeErrorStatus } from '@opencode-manager/shared/opencode'
import { formatTerminalTitle, parseTerminalTitle } from '@opencode-manager/shared/utils'
import type { TerminalInfo, TerminalKind } from '@opencode-manager/shared/types'
import type { OpenCodeClient } from './opencode/client'
import type { CredentialProvider } from './credential-provider'
import type { RepoEnvResolver } from './repo-env'
import { toWebSocketUrl } from './opencode/upstream'
import { bridgeWebSocket, type WebSocketBridge, type WebSocketPeer } from '../utils/websocket-bridge'
import { TerminalHub, TerminalHubRegistry } from './terminal-hub'

type OpenCodePty = Awaited<ReturnType<OpenCodeClient['api']['pty']['list']>>['data'][number]
type OpenCodePtyCreateInput = Parameters<OpenCodeClient['api']['pty']['create']>[0]

type MutableFields<T> = T extends object ? { -readonly [K in keyof T]: T[K] } : T

type MutablePtyCreateInput = MutableFields<OpenCodePtyCreateInput>
type OpenCodePersistentPty = Awaited<ReturnType<OpenCodeClient['api']['experimental']['persistentPty']['list']>>[number]

export interface CreateTerminalInput {
  kind: TerminalKind
  name: string
  actionId?: string
  command?: string
  args?: string[]
  env?: Record<string, string>
}

export interface TerminalSize {
  cols: number
  rows: number
}

export interface TerminalTarget {
  client: OpenCodeClient
  baseUrl: () => string
  includeLocalEnv: boolean
}

export class TerminalNotFoundError extends Error {
  constructor(ptyID: string) {
    super(`Terminal not found: ${ptyID}`)
    this.name = 'TerminalNotFoundError'
  }
}

const DEFERRED_START_SHELL = '/bin/sh'
const DEFERRED_START_SCRIPT = 'stty -echo 2>/dev/null; IFS= read -r _; stty echo 2>/dev/null; exec "$@"'
const DEFERRED_START_HANDLE = 'ocm-terminal'
const DEFERRED_START_RELEASE = '\n'
const DEFERRED_START_KINDS: ReadonlySet<TerminalKind> = new Set(['action', 'setup'])

type DeferredRelease = 'pending' | 'released'

function deferCommandStart(command: string, args: readonly string[]) {
  return {
    command: DEFERRED_START_SHELL,
    args: ['-c', DEFERRED_START_SCRIPT, DEFERRED_START_HANDLE, command, ...args],
  }
}

export class TerminalService {
  constructor(
    private readonly target: TerminalTarget,
    private readonly credentialProvider: Pick<CredentialProvider, 'getGhCliEnv'>,
    private readonly repoEnvService: RepoEnvResolver,
    private readonly openSocket: (url: string) => WebSocket = (url) => new WebSocket(url),
    private readonly hubs: TerminalHubRegistry = new TerminalHubRegistry(),
    private readonly deferredReleases: Map<string, DeferredRelease> = new Map(),
  ) {}

  forTarget(target: TerminalTarget): TerminalService {
    return new TerminalService(
      target,
      this.credentialProvider,
      this.repoEnvService,
      this.openSocket,
      this.hubs,
      this.deferredReleases,
    )
  }

  async list(directory: string): Promise<TerminalInfo[]> {
    const result = await this.target.client.api.pty.list({ location: { directory } })
    return result.data.map((pty) => this.toTerminalInfo(pty))
  }

  async create(directory: string, input: CreateTerminalInput): Promise<TerminalInfo> {
    const deferred =
      input.command !== undefined && DEFERRED_START_KINDS.has(input.kind) && process.platform !== 'win32'
        ? deferCommandStart(input.command, input.args ?? [])
        : undefined
    const localEnv = this.target.includeLocalEnv
      ? {
          ...this.credentialProvider.getGhCliEnv({ cwd: directory }),
          ...(await this.repoEnvService.resolveForDirectory(directory, { kind: 'reveal' })).env,
        }
      : {}
    const ptyInput: MutablePtyCreateInput = {
      location: { directory },
      title: formatTerminalTitle({ kind: input.kind, name: input.name, actionId: input.actionId }),
      env: {
        ...localEnv,
        ...input.env,
      },
    }
    if (deferred) {
      ptyInput.command = deferred.command
      ptyInput.args = deferred.args
    } else {
      if (input.command !== undefined) ptyInput.command = input.command
      if (input.args !== undefined) ptyInput.args = input.args
    }
    const result = await this.target.client.api.pty.create(ptyInput)
    const terminal = this.toTerminalInfo(result.data)
    this.recordTerminal(directory, terminal.id, deferred !== undefined)
    return terminal
  }

  private recordTerminal(directory: string, ptyID: string, deferred: boolean): void {
    if (!deferred) return
    const key = this.hubKey(directory, ptyID)
    if (this.hubs.get(key)) return
    this.deferredReleases.set(key, 'pending')
    const hub = new TerminalHub({
      openUpstream: () => this.openUpstreamSocket(directory, ptyID, 0),
      releaseOnOpen: DEFERRED_START_RELEASE,
    })
    this.hubs.register(key, hub)
    void hub.start()
  }

  private hubKey(directory: string, ptyID: string): string {
    return `${this.target.baseUrl()}\u0000${directory}\u0000${ptyID}`
  }

  async requireTerminal(directory: string, ptyID: string): Promise<TerminalInfo> {
    const terminals = await this.list(directory)
    const terminal = terminals.find((entry) => entry.id === ptyID)
    if (!terminal) {
      throw new TerminalNotFoundError(ptyID)
    }
    return terminal
  }

  async resize(directory: string, ptyID: string, size: TerminalSize): Promise<void> {
    await this.target.client.api.pty.update({ ptyID, location: { directory }, size })
  }

  async remove(directory: string, ptyID: string): Promise<void> {
    try {
      await this.target.client.api.pty.remove({ ptyID, location: { directory } })
    } finally {
      const key = this.hubKey(directory, ptyID)
      this.hubs.dispose(key)
      this.deferredReleases.delete(key)
    }
  }

  async removeAll(directory: string): Promise<void> {
    const terminals = await this.list(directory)
    for (const terminal of terminals) {
      try {
        await this.remove(directory, terminal.id)
      } catch (error: unknown) {
        if (openCodeErrorStatus(error) === 404) continue
        throw error
      }
    }
    await this.removePersistentTerminals(directory)
  }

  async connect(
    directory: string,
    ptyID: string,
    cursor: number | undefined,
    peer: WebSocketPeer,
  ): Promise<WebSocketBridge> {
    await this.requireTerminal(directory, ptyID)

    const key = this.hubKey(directory, ptyID)
    const hub = this.hubs.get(key)
    if (hub?.isAvailable()) return hub.attach(peer, cursor)
    if (hub) {
      if (hub.hasReleased()) this.deferredReleases.set(key, 'released')
      this.hubs.dispose(key)
    }

    const releasePending = this.deferredReleases.get(key) === 'pending'
    const upstream = await this.openUpstreamSocket(directory, ptyID, cursor)
    if (releasePending) this.releaseOnOpen(key, upstream)
    return bridgeWebSocket(upstream, peer)
  }

  private releaseOnOpen(key: string, upstream: WebSocket): void {
    const release = (): void => this.sendRelease(key, upstream)
    if (upstream.readyState === WebSocket.OPEN) {
      release()
      return
    }
    upstream.addEventListener('open', release)
  }

  private sendRelease(key: string, upstream: WebSocket): void {
    if (this.deferredReleases.get(key) !== 'pending') return
    try {
      upstream.send(DEFERRED_START_RELEASE)
    } catch {
      return
    }
    this.deferredReleases.set(key, 'released')
  }

  private async openUpstreamSocket(
    directory: string,
    ptyID: string,
    cursor: number | undefined,
  ): Promise<WebSocket> {
    const result = await this.target.client.api.pty.connect.token({
      ptyID,
      location: { directory },
      'x-opencode-ticket': '1',
    })

    const base = new URL(this.target.baseUrl())
    if (!base.pathname.endsWith('/')) base.pathname += '/'
    const socketUrl = new URL(`api/pty/${encodeURIComponent(ptyID)}/connect`, base)
    socketUrl.searchParams.set('ticket', result.data.ticket)
    socketUrl.searchParams.set('location[directory]', directory)
    if (cursor !== undefined) socketUrl.searchParams.set('cursor', String(cursor))

    return this.openSocket(toWebSocketUrl(socketUrl.toString()))
  }

  private async removePersistentTerminals(directory: string): Promise<void> {
    let cursor: string | undefined
    do {
      const page = await this.target.client.api.session.list({ directory, cursor })
      for (const session of page.data) {
        await this.removeSessionPersistentTerminals(session.id)
      }
      cursor = page.cursor.next ?? undefined
    } while (cursor !== undefined)
  }

  private async removeSessionPersistentTerminals(sessionID: string): Promise<void> {
    let terminals: OpenCodePersistentPty[]
    try {
      terminals = await this.target.client.api.experimental.persistentPty.list({ sessionID })
    } catch (error: unknown) {
      if (openCodeErrorStatus(error) === 404) return
      throw error
    }

    for (const terminal of terminals) {
      try {
        await this.target.client.api.experimental.persistentPty.remove({ ptyID: terminal.id })
      } catch (error: unknown) {
        if (openCodeErrorStatus(error) === 404) continue
        throw error
      }
    }
  }

  private toTerminalInfo(pty: OpenCodePty): TerminalInfo {
    const parsed = parseTerminalTitle(pty.title)
    const terminal: TerminalInfo = {
      id: pty.id,
      title: parsed.title,
      kind: parsed.kind,
      cwd: pty.cwd,
      status: pty.status,
    }
    if (parsed.actionId) terminal.actionId = parsed.actionId
    if (pty.exitCode !== undefined) terminal.exitCode = pty.exitCode
    return terminal
  }
}
