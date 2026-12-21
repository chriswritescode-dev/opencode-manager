import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, waitFor } from '@testing-library/react'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { makeSession } from '@/test/fixtures/api'
import { renderSessionPage } from '@/test/sessionPage'
import {
  attentionKey,
  isSessionUnread,
  parseAttention,
  serializeAttention,
  sessionRowIndicator,
  useSessionAttentionStore,
  type SessionAttentionState,
  type SessionAttentionRecord,
} from './sessionAttentionStore'

function resetStore() {
  useSessionAttentionStore.setState({
    version: 1,
    baselines: {},
    records: {},
    live: { serverId: null, unreadCount: 0, needsInputCount: 0, sessions: {} },
  })
}

function attentionState(
  baselines: Record<string, number> = {},
  records: Record<string, SessionAttentionRecord> = {},
): SessionAttentionState {
  return { version: 1, baselines, records }
}

const roundTripCases: SessionAttentionState[] = [
  attentionState(),
  attentionState({ [LOCAL_OPENCODE_SERVER_ID]: 1000 }),
  attentionState(
    { [LOCAL_OPENCODE_SERVER_ID]: 1000, srv_remote: 2000 },
    {
      [attentionKey(LOCAL_OPENCODE_SERVER_ID, 'ses_1')]: { lastViewedAt: 1500 },
      [attentionKey(LOCAL_OPENCODE_SERVER_ID, 'ses_2')]: { manualUnread: true, muted: false },
      [attentionKey('srv_remote', 'ses_3')]: { hidden: true, muted: true, lastViewedAt: 2500 },
    },
  ),
]

const unreadCases: Array<{
  name: string
  input: { record?: SessionAttentionRecord; baseline?: number; activityAt: number }
  expected: boolean
}> = [
  { name: 'muted suppresses unread activity', input: { record: { muted: true }, baseline: 100, activityAt: 200 }, expected: false },
  { name: 'manual unread wins over a recent view', input: { record: { manualUnread: true, lastViewedAt: 500 }, baseline: 100, activityAt: 200 }, expected: true },
  { name: 'never viewed with no baseline is read', input: { activityAt: 200 }, expected: false },
  { name: 'never viewed with baseline is unread after activity', input: { baseline: 100, activityAt: 200 }, expected: true },
  { name: 'viewed before activity is unread', input: { record: { lastViewedAt: 100 }, baseline: 50, activityAt: 200 }, expected: true },
  { name: 'viewed after activity is read', input: { record: { lastViewedAt: 300 }, baseline: 50, activityAt: 200 }, expected: false },
]

describe('sessionAttentionStore codec', () => {
  it.each(roundTripCases)('round-trips attention state %#', (state) => {
    expect(parseAttention(serializeAttention(state))).toEqual(state)
  })

  it.each([
    ['malformed json', 'not-json{{'],
    ['wrong version', JSON.stringify({ version: 2, baselines: {}, records: {} })],
    ['non-object', '42'],
    ['array', '[]'],
    ['missing records', JSON.stringify({ version: 1, baselines: {} })],
  ])('returns the empty state for %s', (_label, text) => {
    expect(parseAttention(text)).toEqual(attentionState())
  })

  it('returns the empty state for missing text', () => {
    expect(parseAttention(null)).toEqual(attentionState())
  })
})

describe('isSessionUnread', () => {
  it.each(unreadCases)('$name', ({ input, expected }) => {
    expect(isSessionUnread(input)).toBe(expected)
  })
})

describe('sessionRowIndicator', () => {
  it('prioritises needs input over running over unread', () => {
    expect(sessionRowIndicator({ needsInput: true, running: true, unread: true })).toBe('needs-input')
    expect(sessionRowIndicator({ needsInput: false, running: true, unread: true })).toBe('running')
    expect(sessionRowIndicator({ needsInput: false, running: false, unread: true })).toBe('unread')
    expect(sessionRowIndicator({ needsInput: false, running: false, unread: false })).toBeNull()
  })
})

describe('sessionAttentionStore actions', () => {
  beforeEach(() => {
    resetStore()
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('sets a baseline once per server', () => {
    useSessionAttentionStore.getState().ensureBaseline('srv_a', 100)
    useSessionAttentionStore.getState().ensureBaseline('srv_a', 200)
    expect(useSessionAttentionStore.getState().baselines.srv_a).toBe(100)
  })

  it('marks a session viewed and clears manual unread', () => {
    useSessionAttentionStore.getState().setUnread('srv_a', 'ses_1', true)
    useSessionAttentionStore.getState().markViewed('srv_a', 'ses_1', 500)
    useSessionAttentionStore.getState().markViewed('srv_a', 'ses_1', 400)
    const record = useSessionAttentionStore.getState().records[attentionKey('srv_a', 'ses_1')]
    expect(record?.lastViewedAt).toBe(500)
    expect(record?.manualUnread).toBe(false)
  })

  it('marks many sessions viewed atomically with a live activity clamp and clears manual unread', () => {
    useSessionAttentionStore.setState({
      live: {
        serverId: 'srv_a',
        unreadCount: 2,
        needsInputCount: 0,
        sessions: {
          ses_1: { title: 'One', path: '/p/one', activityAt: 900 },
          ses_2: { title: 'Two', path: '/p/two', activityAt: 200 },
        },
      },
    })
    useSessionAttentionStore.getState().setUnread('srv_a', 'ses_1', true)
    useSessionAttentionStore.getState().setUnread('srv_a', 'ses_2', true)
    const setItemSpy = vi.spyOn(localStorage, 'setItem')
    setItemSpy.mockClear()

    useSessionAttentionStore.getState().markManyViewed('srv_a', ['ses_1', 'ses_2'], 600)

    expect(setItemSpy).toHaveBeenCalledTimes(1)
    expect(useSessionAttentionStore.getState().records[attentionKey('srv_a', 'ses_1')]).toEqual({
      lastViewedAt: 900,
      manualUnread: false,
    })
    expect(useSessionAttentionStore.getState().records[attentionKey('srv_a', 'ses_2')]).toEqual({
      lastViewedAt: 600,
      manualUnread: false,
    })

    setItemSpy.mockClear()
    useSessionAttentionStore.getState().markManyViewed('srv_a', [], 1000)
    expect(setItemSpy).not.toHaveBeenCalled()
  })

  it('restores prior records and removes previously absent keys atomically', () => {
    useSessionAttentionStore.getState().setHidden('srv_a', 'ses_1', true)
    useSessionAttentionStore.getState().markViewed('srv_a', 'ses_2', 500)
    const snapshot = {
      ses_1: undefined,
      ses_2: { lastViewedAt: 100, manualUnread: true, muted: true },
    } satisfies Record<string, SessionAttentionRecord | undefined>
    const setItemSpy = vi.spyOn(localStorage, 'setItem')
    setItemSpy.mockClear()

    useSessionAttentionStore.getState().restoreRecords('srv_a', snapshot)

    expect(setItemSpy).toHaveBeenCalledTimes(1)
    expect(useSessionAttentionStore.getState().records[attentionKey('srv_a', 'ses_1')]).toBeUndefined()
    expect(useSessionAttentionStore.getState().records[attentionKey('srv_a', 'ses_2')]).toEqual({
      lastViewedAt: 100,
      manualUnread: true,
      muted: true,
    })

    setItemSpy.mockClear()
    useSessionAttentionStore.getState().restoreRecords('srv_a', {})
    expect(setItemSpy).not.toHaveBeenCalled()
  })

  it('persists attention mutations and reloads them through the codec', () => {
    useSessionAttentionStore.getState().setMuted('srv_a', 'ses_1', true)
    useSessionAttentionStore.getState().markViewed('srv_a', 'ses_1', 700)
    const stored = localStorage.getItem('oc:session-attention:v1')
    expect(stored).not.toBeNull()
    expect(parseAttention(stored)).toEqual({
      version: 1,
      baselines: {},
      records: { [attentionKey('srv_a', 'ses_1')]: { muted: true, lastViewedAt: 700, manualUnread: false } },
    })
  })

  it('forgets a single session record', () => {
    useSessionAttentionStore.getState().setHidden('srv_a', 'ses_1', true)
    useSessionAttentionStore.getState().setHidden('srv_a', 'ses_2', true)
    useSessionAttentionStore.getState().forget('srv_a', 'ses_1')
    expect(useSessionAttentionStore.getState().records[attentionKey('srv_a', 'ses_1')]).toBeUndefined()
    expect(useSessionAttentionStore.getState().records[attentionKey('srv_a', 'ses_2')]).toEqual({ hidden: true })
  })

  it('keeps at most 2000 records and drops the oldest viewed', () => {
    for (let index = 0; index < 2001; index++) {
      useSessionAttentionStore.getState().markViewed('srv_a', `ses_${index}`, index + 1)
    }
    const records = useSessionAttentionStore.getState().records
    expect(Object.keys(records)).toHaveLength(2000)
    expect(records[attentionKey('srv_a', 'ses_0')]).toBeUndefined()
    expect(records[attentionKey('srv_a', 'ses_2000')]).toBeDefined()
  })

  it('keeps flagged records when pruning instead of evicting them first', () => {
    const store = useSessionAttentionStore.getState()
    store.setHidden('srv_a', 'ses_hidden', true)
    store.setMuted('srv_a', 'ses_muted', true)
    store.setUnread('srv_a', 'ses_manual', true)
    for (let index = 0; index < 2000; index++) {
      useSessionAttentionStore.getState().markViewed('srv_a', `ses_${index}`, index + 1)
    }
    const records = useSessionAttentionStore.getState().records
    expect(Object.keys(records)).toHaveLength(2000)
    expect(records[attentionKey('srv_a', 'ses_hidden')]).toBeDefined()
    expect(records[attentionKey('srv_a', 'ses_muted')]).toBeDefined()
    expect(records[attentionKey('srv_a', 'ses_manual')]).toBeDefined()
    expect(records[attentionKey('srv_a', 'ses_0')]).toBeUndefined()
  })

  it('publishes the live header summary without persisting it', () => {
    useSessionAttentionStore.getState().publishLive({
      serverId: 'srv_a',
      unreadCount: 2,
      needsInputCount: 1,
      sessions: { ses_1: { title: 'One', path: '/p/one' } },
    })
    expect(useSessionAttentionStore.getState().live.unreadCount).toBe(2)
    expect(localStorage.getItem('oc:session-attention:v1')).toBeNull()
  })
})

describe('SessionDetail attention recording', () => {
  beforeEach(() => {
    resetStore()
    localStorage.clear()
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  })

  it('records lastViewedAt when a session page opens', async () => {
    const session = makeSession({ id: 'session-1', location: { directory: '/test/repo' }, time: { created: 1, updated: 900 } })
    renderSessionPage({ session })

    await waitFor(() => {
      const record = useSessionAttentionStore.getState().records[attentionKey(LOCAL_OPENCODE_SERVER_ID, 'session-1')]
      expect(record?.lastViewedAt).toBeGreaterThan(0)
    })
  })

  it('covers live activity that arrives while the session stays open', async () => {
    const session = makeSession({ id: 'session-1', location: { directory: '/test/repo' }, time: { created: 1, updated: 900 } })
    renderSessionPage({ session })
    const key = attentionKey(LOCAL_OPENCODE_SERVER_ID, 'session-1')

    await waitFor(() => {
      expect(useSessionAttentionStore.getState().records[key]?.lastViewedAt).toBeGreaterThan(0)
    })

    const activityAt = Date.now() + 60000
    act(() => {
      useSessionAttentionStore.getState().publishLive({
        serverId: LOCAL_OPENCODE_SERVER_ID,
        unreadCount: 1,
        needsInputCount: 0,
        sessions: { 'session-1': { title: 'Session', path: '/repos/1/sessions/session-1', activityAt } },
      })
    })

    await waitFor(() => {
      expect(useSessionAttentionStore.getState().records[key]?.lastViewedAt).toBeGreaterThanOrEqual(activityAt)
    })
    expect(isSessionUnread({ record: useSessionAttentionStore.getState().records[key], activityAt })).toBe(false)
  })

  it('marks the session viewed when the page becomes visible again', async () => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    const session = makeSession({ id: 'session-1', location: { directory: '/test/repo' }, time: { created: 1, updated: 900 } })
    renderSessionPage({ session })
    const key = attentionKey(LOCAL_OPENCODE_SERVER_ID, 'session-1')
    expect(useSessionAttentionStore.getState().records[key]).toBeUndefined()

    const activityAt = Date.now()
    act(() => {
      useSessionAttentionStore.getState().publishLive({
        serverId: LOCAL_OPENCODE_SERVER_ID,
        unreadCount: 1,
        needsInputCount: 0,
        sessions: { 'session-1': { title: 'Session', path: '/repos/1/sessions/session-1', activityAt } },
      })
    })
    expect(useSessionAttentionStore.getState().records[key]).toBeUndefined()

    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })

    await waitFor(() => {
      expect(useSessionAttentionStore.getState().records[key]?.lastViewedAt).toBeGreaterThanOrEqual(activityAt)
    })
  })

  it('preserves manual unread when activity or focus arrives for the open session', async () => {
    const session = makeSession({ id: 'session-1', location: { directory: '/test/repo' }, time: { created: 1, updated: 900 } })
    renderSessionPage({ session })
    const key = attentionKey(LOCAL_OPENCODE_SERVER_ID, 'session-1')

    await waitFor(() => {
      expect(useSessionAttentionStore.getState().records[key]?.lastViewedAt).toBeGreaterThan(0)
    })

    act(() => {
      useSessionAttentionStore.getState().setUnread(LOCAL_OPENCODE_SERVER_ID, 'session-1', true)
    })
    expect(useSessionAttentionStore.getState().records[key]?.manualUnread).toBe(true)

    act(() => {
      useSessionAttentionStore.getState().publishLive({
        serverId: LOCAL_OPENCODE_SERVER_ID,
        unreadCount: 1,
        needsInputCount: 0,
        sessions: { 'session-1': { title: 'Session', path: '/repos/1/sessions/session-1', activityAt: Date.now() + 1000 } },
      })
    })
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })

    expect(useSessionAttentionStore.getState().records[key]?.manualUnread).toBe(true)
  })
})
