import { describe, it, expect } from 'vitest'
import {
  buildAllPinnedSessionKeys,
  buildPinnedSessionKeys,
  buildScopedSessionKey,
  getSessionKey,
} from './sessionKey'

describe('getSessionKey', () => {
  it('combines the session directory and id', () => {
    expect(getSessionKey({ id: 'ses_1', location: { directory: '/w/a' } })).toBe('/w/a:ses_1')
  })
})

describe('buildScopedSessionKey', () => {
  it('combines the server id with the session key', () => {
    expect(buildScopedSessionKey('srv_remote', '/w/a', 'ses_1')).toBe('srv_remote:/w/a:ses_1')
  })
})

describe('buildPinnedSessionKeys', () => {
  it('builds a session key for each pin', () => {
    const keys = buildPinnedSessionKeys([{ directory: '/a', sessionId: 's1' }])

    expect(keys.has('/a:s1')).toBe(true)
    expect(keys.size).toBe(1)
  })

  it('only includes pins for the requested server and defaults to local', () => {
    const pins = [
      { directory: '/a', sessionId: 'local_default', pinnedAt: 1 },
      { directory: '/a', sessionId: 'local_explicit', serverId: 'local', pinnedAt: 2 },
      { directory: '/a', sessionId: 'remote', serverId: 'srv_remote', pinnedAt: 3 },
    ]

    const localKeys = buildPinnedSessionKeys(pins)
    const remoteKeys = buildPinnedSessionKeys(pins, 'srv_remote')

    expect(localKeys.has('/a:local_default')).toBe(true)
    expect(localKeys.has('/a:local_explicit')).toBe(true)
    expect(localKeys.has('/a:remote')).toBe(false)
    expect(localKeys.size).toBe(2)
    expect(remoteKeys.has('/a:remote')).toBe(true)
    expect(remoteKeys.has('/a:local_default')).toBe(false)
    expect(remoteKeys.has('/a:local_explicit')).toBe(false)
    expect(remoteKeys.size).toBe(1)
  })
})

describe('buildAllPinnedSessionKeys', () => {
  it('builds scoped keys across every server and isolates identical session ids', () => {
    const keys = buildAllPinnedSessionKeys([
      { directory: '/a', sessionId: 's1' },
      { directory: '/a', sessionId: 's1', serverId: 'srv_remote' },
    ])

    expect(keys.has('local:/a:s1')).toBe(true)
    expect(keys.has('srv_remote:/a:s1')).toBe(true)
    expect(keys.size).toBe(2)
  })
})
