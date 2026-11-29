import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SSESubscribeRequest, SSEVisibilityRequest } from '@opencode-manager/shared/schemas'
import { OpenCodeEventStream, TestEventStreamTransport } from '..'
import type { EventStreamHealthState } from '..'

class RejectingSubscribeTransport extends TestEventStreamTransport {
  override async post(path: string, body: SSESubscribeRequest | SSEVisibilityRequest): Promise<boolean> {
    this.posts.push({ path, body })
    return false
  }
}

class DeferredSubscribeTransport extends TestEventStreamTransport {
  private resolvers: Array<(value: boolean) => void> = []

  override post(path: string, body: SSESubscribeRequest | SSEVisibilityRequest): Promise<boolean> {
    this.posts.push({ path, body })
    return new Promise<boolean>((resolve) => {
      this.resolvers.push(resolve)
    })
  }

  resolvePosts(success = true): void {
    const resolvers = this.resolvers
    this.resolvers = []
    resolvers.forEach((resolve) => resolve(success))
  }
}

describe('OpenCodeEventStream', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('delivers raw events to the global monitor', () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })
    const onEvent = vi.fn()

    stream.subscribeGlobalMonitor({ directories: ['/repo'], onEvent })
    transport.openConnection()
    transport.connected()
    transport.message({
      directory: '/repo',
      payload: {
        id: 'evt_1',
        created: 1000,
        type: 'permission.asked',
        data: { id: 'perm_1', sessionID: 'session-1', action: 'read', resources: ['/repo'] },
      },
    })

    expect(onEvent).toHaveBeenCalledWith({
      id: 'evt_1',
      created: 1000,
      type: 'permission.asked',
      data: { id: 'perm_1', sessionID: 'session-1', action: 'read', resources: ['/repo'] },
      directory: '/repo',
    })
  })

  it('delivers location-less events without a directory', () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })
    const onEvent = vi.fn()

    stream.subscribeGlobalMonitor({ directories: ['/repo'], onEvent })
    transport.openConnection()
    transport.connected()
    transport.message({
      directory: null,
      payload: { id: 'evt_2', created: 1001, type: 'provider.updated', data: {} },
    })
    transport.message({ payload: { id: 'evt_3', created: 1002, type: 'credential.updated', data: { integrationID: 'openai', credentialID: 'cred_1' } } })

    expect(onEvent).toHaveBeenNthCalledWith(1, {
      id: 'evt_2',
      created: 1001,
      type: 'provider.updated',
      data: {},
    })
    expect(onEvent).toHaveBeenNthCalledWith(2, {
      id: 'evt_3',
      created: 1002,
      type: 'credential.updated',
      data: { integrationID: 'openai', credentialID: 'cred_1' },
    })
  })

  it('passes through a bare event without an envelope and drops frames without a type', () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })
    const onEvent = vi.fn()

    stream.subscribeGlobalMonitor({ directories: ['/repo'], onEvent })
    transport.openConnection()
    transport.connected()
    const hostKeyRequest = {
      id: 'r1',
      host: 'example.com',
      ip: '10.0.0.1',
      keyType: 'ssh-ed25519',
      fingerprint: 'SHA256:test',
      timestamp: 1,
      isKeyChanged: false,
    }
    transport.message({ type: 'ssh.host-key-request', properties: hostKeyRequest })
    transport.message({ payload: { data: {} } })

    expect(onEvent).toHaveBeenCalledTimes(1)
    expect(onEvent).toHaveBeenCalledWith({
      type: 'ssh.host-key-request',
      properties: hostKeyRequest,
    })
  })

  it('copies the envelope server id onto remote events only', () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })
    const onEvent = vi.fn()

    stream.subscribeGlobalMonitor({ directories: ['/repo'], onEvent })
    transport.openConnection()
    transport.connected()
    transport.message({
      directory: '/repo',
      serverId: 'srv_abc',
      payload: {
        id: 'evt_4',
        created: 1003,
        type: 'session.created',
        durable: { aggregateID: 'session-1', seq: 4, version: 1 },
        data: {
          sessionID: 'session-1',
          projectID: 'proj_1',
          location: { directory: '/repo' },
          slug: 'session-1',
          version: '1',
        },
      },
    })
    transport.message({
      directory: '/repo',
      payload: {
        id: 'evt_5',
        created: 1004,
        type: 'session.idle',
        data: { sessionID: 'session-1' },
      },
    })

    expect(onEvent).toHaveBeenNthCalledWith(1, {
      id: 'evt_4',
      created: 1003,
      type: 'session.created',
      durable: { aggregateID: 'session-1', seq: 4, version: 1 },
      data: {
        sessionID: 'session-1',
        projectID: 'proj_1',
        location: { directory: '/repo' },
        slug: 'session-1',
        version: '1',
      },
      directory: '/repo',
      serverId: 'srv_abc',
    })
    expect(onEvent).toHaveBeenNthCalledWith(2, {
      id: 'evt_5',
      created: 1004,
      type: 'session.idle',
      data: { sessionID: 'session-1' },
      directory: '/repo',
    })
  })

  it('publishes health through monitor output', () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })
    const healthStates: EventStreamHealthState[] = []

    stream.subscribeGlobalMonitor({
      directories: [],
      onEvent: vi.fn(),
      onHealthChange: (health) => healthStates.push(health),
    })

    transport.openConnection()

    expect(healthStates.at(-1)).toMatchObject({ isConnected: true, isHealthy: true, isStalled: false })
  })

  it('recovers when a connection never opens', async () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })

    stream.subscribeGlobalMonitor({ directories: [], onEvent: vi.fn() })
    expect(transport.openedUrls).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(10_000)
    expect(transport.closeCount).toBeGreaterThan(0)

    await vi.advanceTimersByTimeAsync(1_000)
    expect(transport.openedUrls.length).toBeGreaterThan(1)
  })

  it('reconnects when the watchdog detects a stall', async () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })

    stream.subscribeGlobalMonitor({ directories: [], onEvent: vi.fn() })
    transport.openConnection()

    await vi.advanceTimersByTimeAsync(105_001)

    expect(transport.closeCount).toBeGreaterThan(0)
  })

  it('diffs global monitor directories through the transport adapter', async () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })

    const subscription = stream.subscribeGlobalMonitor({ directories: ['/repo-a'], onEvent: vi.fn() })
    transport.openConnection()
    transport.connected('client-1')

    subscription.updateDirectories(['/repo-a', '/repo-b'])
    await Promise.resolve()
    subscription.updateDirectories(['/repo-b'])
    await Promise.resolve()

    expect(transport.posts).toContainEqual({
      path: '/api/sse/subscribe',
      body: { clientId: 'client-1', directories: ['/repo-b'] },
    })
    expect(transport.posts).toContainEqual({
      path: '/api/sse/unsubscribe',
      body: { clientId: 'client-1', directories: ['/repo-a'] },
    })
  })

  it('opens the initial EventSource without directories in the URL', async () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })

    stream.subscribeGlobalMonitor({ directories: ['/repo'], onEvent: vi.fn() })

    expect(transport.openedUrls).toHaveLength(1)
    const url = new URL(transport.openedUrls[0])
    expect(url.pathname).toBe('/api/sse/stream')
    expect(url.searchParams.has('directories')).toBe(false)

    transport.openConnection()
    transport.connected('client-1')
    await vi.advanceTimersByTimeAsync(0)

    expect(transport.posts).toContainEqual({
      path: '/api/sse/subscribe',
      body: { clientId: 'client-1', directories: ['/repo'] },
    })
  })

  it('subscribes every first subscriber directory after the connection opens', async () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })

    stream.subscribeGlobalMonitor({ directories: ['/repo-a', '/repo-b'], onEvent: vi.fn() })

    expect(transport.openedUrls).toHaveLength(1)
    expect(new URL(transport.openedUrls[0]).searchParams.has('directories')).toBe(false)

    transport.openConnection()
    transport.connected('client-1')
    await vi.advanceTimersByTimeAsync(0)

    expect(transport.posts).toContainEqual({
      path: '/api/sse/subscribe',
      body: { clientId: 'client-1', directories: ['/repo-a', '/repo-b'] },
    })
  })

  it('marks health unhealthy when backend connected event reports no upstream connection', () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })
    const healthStates: EventStreamHealthState[] = []

    stream.subscribeGlobalMonitor({
      directories: [],
      onEvent: vi.fn(),
      onHealthChange: (health) => healthStates.push(health),
    })

    transport.openConnection()
    transport.connectedPayload({ clientId: 'client-1', connected: 0, total: 1 })

    const unhealthyState = healthStates.at(-1)
    expect(unhealthyState?.isConnected).toBe(true)
    expect(unhealthyState?.isHealthy).toBe(false)

    transport.connectedPayload({ clientId: 'client-1', connected: 1, total: 1 })

    const healthyState = healthStates.at(-1)
    expect(healthyState?.isConnected).toBe(true)
    expect(healthyState?.isHealthy).toBe(true)
  })

  it('notifies the global monitor when the upstream stream resynchronizes', () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })
    const onResync = vi.fn()

    stream.subscribeGlobalMonitor({ directories: ['/repo'], onEvent: vi.fn(), onResync })
    transport.openConnection()
    transport.connected()
    transport.resync()

    expect(onResync).toHaveBeenCalledTimes(1)
    expect(onResync).toHaveBeenCalledWith(['/repo'], undefined)
  })

  it('passes the server id of a remote resync to the global monitor', () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })
    const onResync = vi.fn()

    stream.subscribeGlobalMonitor({ directories: ['/repo'], onEvent: vi.fn(), onResync })
    transport.openConnection()
    transport.connected()
    transport.resync({ timestamp: 1, serverId: 'srv_remote' })

    expect(onResync).toHaveBeenCalledWith(['/repo'], 'srv_remote')
  })

  it('reports visibility through the transport adapter', async () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })

    const subscription = stream.subscribeGlobalMonitor({ directories: ['/repo'], onEvent: vi.fn() })
    transport.openConnection()
    transport.connected('client-1')
    subscription.reportVisibility(true, 'session-1')
    await Promise.resolve()

    expect(transport.posts).toContainEqual({
      path: '/api/sse/visibility',
      body: { clientId: 'client-1', visible: true, activeSessionId: 'session-1', activeServerId: 'local' },
    })
  })

  it('reports the active server id for a remote server route', async () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })

    const subscription = stream.subscribeGlobalMonitor({ directories: ['srv_a|/repo'], onEvent: vi.fn() })
    transport.openConnection()
    transport.connected('client-1')
    subscription.reportVisibility(true, 'session-1', 'srv_a')
    await Promise.resolve()

    expect(transport.posts).toContainEqual({
      path: '/api/sse/visibility',
      body: { clientId: 'client-1', visible: true, activeSessionId: 'session-1', activeServerId: 'srv_a' },
    })
  })

  it('notifies the global monitor with directories subscribed mid-connection', async () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })
    const onDirectoriesSubscribed = vi.fn()

    const subscription = stream.subscribeGlobalMonitor({
      directories: ['/repo-a'],
      onEvent: vi.fn(),
      onDirectoriesSubscribed,
    })
    transport.openConnection()
    transport.connected('client-1')
    await vi.advanceTimersByTimeAsync(0)
    onDirectoriesSubscribed.mockClear()

    subscription.updateDirectories(['/repo-a', '/repo-b'])
    await vi.advanceTimersByTimeAsync(0)

    expect(onDirectoriesSubscribed).toHaveBeenCalledWith(['/repo-b'])
  })

  it('notifies the global monitor for pending directories flushed after connect', async () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })
    const onDirectoriesSubscribed = vi.fn()

    stream.subscribeGlobalMonitor({ directories: ['/repo'], onEvent: vi.fn(), onDirectoriesSubscribed })
    expect(onDirectoriesSubscribed).not.toHaveBeenCalled()

    transport.openConnection()
    transport.connected('client-1')
    await vi.advanceTimersByTimeAsync(0)

    expect(onDirectoriesSubscribed).toHaveBeenCalledWith(['/repo'])
  })

  it('does not notify the global monitor when the subscribe request fails', async () => {
    const transport = new RejectingSubscribeTransport()
    const stream = new OpenCodeEventStream({ transport })
    const onDirectoriesSubscribed = vi.fn()

    stream.subscribeGlobalMonitor({ directories: ['/repo'], onEvent: vi.fn(), onDirectoriesSubscribed })
    transport.openConnection()
    transport.connected('client-1')
    await vi.advanceTimersByTimeAsync(0)

    expect(onDirectoriesSubscribed).not.toHaveBeenCalled()
  })

  it('ignores a subscribe response that resolves after the stream reconnected', async () => {
    const transport = new DeferredSubscribeTransport()
    const stream = new OpenCodeEventStream({ transport })
    const onDirectoriesSubscribed = vi.fn()

    stream.subscribeGlobalMonitor({ directories: ['/repo'], onEvent: vi.fn(), onDirectoriesSubscribed })
    transport.openConnection()
    transport.connected('client-1')
    await vi.advanceTimersByTimeAsync(0)

    expect(transport.posts).toContainEqual({
      path: '/api/sse/subscribe',
      body: { clientId: 'client-1', directories: ['/repo'] },
    })

    transport.fail()
    transport.openConnection()
    transport.connected('client-2')

    transport.resolvePosts()
    await vi.advanceTimersByTimeAsync(0)

    expect(onDirectoriesSubscribed).not.toHaveBeenCalled()
  })

  it('does not notify a directory removed while its subscribe request is in flight', async () => {
    const transport = new DeferredSubscribeTransport()
    const stream = new OpenCodeEventStream({ transport })
    const onDirectoriesSubscribed = vi.fn()

    const subscription = stream.subscribeGlobalMonitor({
      directories: ['/repo'],
      onEvent: vi.fn(),
      onDirectoriesSubscribed,
    })
    transport.openConnection()
    transport.connected('client-1')
    await vi.advanceTimersByTimeAsync(0)

    subscription.updateDirectories([])

    transport.resolvePosts()
    await vi.advanceTimersByTimeAsync(0)

    expect(onDirectoriesSubscribed).not.toHaveBeenCalled()
  })

  it('closes the connection on pagehide without scheduling a reconnect', async () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })

    stream.subscribeGlobalMonitor({ directories: ['/repo'], onEvent: vi.fn() })
    transport.openConnection()
    transport.connected()
    expect(transport.openedUrls).toHaveLength(1)

    window.dispatchEvent(new Event('pagehide'))

    expect(transport.closeCount).toBe(1)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(transport.openedUrls).toHaveLength(1)
  })

  it('reconnects from bfcache without directories in the URL and resubscribes them', async () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })

    stream.subscribeGlobalMonitor({ directories: ['/repo-a', '/repo-b'], onEvent: vi.fn() })
    transport.openConnection()
    transport.connected('client-1')
    await vi.advanceTimersByTimeAsync(0)

    window.dispatchEvent(new Event('pagehide'))

    const pageshow = new Event('pageshow')
    Object.defineProperty(pageshow, 'persisted', { value: true })
    window.dispatchEvent(pageshow)

    expect(transport.openedUrls).toHaveLength(2)
    const url = new URL(transport.openedUrls[1])
    expect(url.pathname).toBe('/api/sse/stream')
    expect(url.searchParams.has('directories')).toBe(false)

    transport.openConnection()
    transport.connected('client-2')
    await vi.advanceTimersByTimeAsync(0)

    expect(transport.posts).toContainEqual({
      path: '/api/sse/subscribe',
      body: { clientId: 'client-2', directories: ['/repo-a', '/repo-b'] },
    })
  })

  it('resubscribes all current directories after a reconnect following a connection error', async () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })

    const subscription = stream.subscribeGlobalMonitor({ directories: ['/repo-a'], onEvent: vi.fn() })
    transport.openConnection()
    transport.connected('client-1')
    await vi.advanceTimersByTimeAsync(0)

    subscription.updateDirectories(['/repo-a', '/repo-b'])
    await vi.advanceTimersByTimeAsync(0)
    transport.posts.length = 0

    transport.fail()
    await vi.advanceTimersByTimeAsync(1_000)
    transport.openConnection()
    transport.connected('client-2')
    await vi.advanceTimersByTimeAsync(0)

    expect(transport.posts).toContainEqual({
      path: '/api/sse/subscribe',
      body: { clientId: 'client-2', directories: ['/repo-a', '/repo-b'] },
    })
  })

  it('does not reconnect on a pageshow that is not from bfcache', () => {
    const transport = new TestEventStreamTransport()
    const stream = new OpenCodeEventStream({ transport })

    stream.subscribeGlobalMonitor({ directories: ['/repo'], onEvent: vi.fn() })
    transport.openConnection()
    transport.connected()
    expect(transport.openedUrls).toHaveLength(1)

    const pageshow = new Event('pageshow')
    Object.defineProperty(pageshow, 'persisted', { value: false })
    window.dispatchEvent(pageshow)

    expect(transport.openedUrls).toHaveLength(1)
  })
})
