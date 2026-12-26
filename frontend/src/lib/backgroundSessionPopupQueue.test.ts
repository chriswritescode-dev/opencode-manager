import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PendingForm, PendingPermission } from '@/contexts/event-context'
import {
  collectActiveRootSessionIds,
  collectExcludedAutomatedAgentIds,
  createBackgroundSessionPopupQueue,
  isAutomatedBackgroundSession,
  isPopupSurfaceReady,
  matchesWildcard,
  parsePopupFilterPatterns,
  resolveRootSessionIdFromParents,
  type BackgroundPopupItem,
  type BackgroundPopupQueue,
  type BackgroundPopupQueueDeps,
} from '@/lib/backgroundSessionPopupQueue'

function permission(
  id: string,
  sessionID: string,
  serverId = 'server-1',
  extra: Partial<PendingPermission> = {},
): PendingPermission {
  return {
    id,
    sessionID,
    serverId,
    action: 'bash',
    resources: [],
    metadata: {},
    ...extra,
  }
}

function form(
  id: string,
  sessionID: string,
  serverId = 'server-1',
  extra: Partial<PendingForm> = {},
): PendingForm {
  return {
    id,
    sessionID,
    serverId,
    title: 'Question',
    fields: [],
    ...extra,
  }
}

function createHarness(overrides: Partial<BackgroundPopupQueueDeps> = {}) {
  const state = {
    enabled: true,
    surfaceReady: true,
    canNotifyBlocked: true,
    viewed: new Set<string>(),
    muted: new Set<string>(),
    activeRoots: new Set<string>(),
    activeRootCalls: 0,
    parents: new Map<string, string | null>(),
    time: 0,
  }
  const changes: Array<{ active: BackgroundPopupItem | null; count: number }> = []
  const blocked: BackgroundPopupItem[] = []
  const deps: BackgroundPopupQueueDeps = {
    isEnabled: () => state.enabled,
    isViewed: (sessionID, rootID) => state.viewed.has(sessionID) || state.viewed.has(rootID),
    isMuted: (serverId, rootID) => state.muted.has(`${serverId}|${rootID}`),
    resolveRootSessionId: (sessionID) => resolveRootSessionIdFromParents(sessionID, state.parents),
    getActiveRootSessionIds: () => {
      state.activeRootCalls += 1
      return state.activeRoots
    },
    isSurfaceReady: () => state.surfaceReady,
    canNotifyBlocked: () => state.canNotifyBlocked,
    onChange: (active, count) => {
      changes.push({ active, count })
    },
    onNotifyBlocked: (item) => {
      blocked.push(item)
    },
    now: () => state.time,
    ...overrides,
  }
  const queue: BackgroundPopupQueue = createBackgroundSessionPopupQueue(deps)
  return {
    queue,
    state,
    changes,
    blocked,
    advance(ms: number) {
      state.time += ms
      vi.advanceTimersByTime(ms)
    },
  }
}

describe('resolveRootSessionIdFromParents', () => {
  it('walks parent links to the root session', () => {
    const parents = new Map<string, string | null>([
      ['root', null],
      ['child', 'root'],
      ['grandchild', 'child'],
    ])
    expect(resolveRootSessionIdFromParents('grandchild', parents)).toBe('root')
    expect(resolveRootSessionIdFromParents('root', parents)).toBe('root')
    expect(resolveRootSessionIdFromParents('missing', parents)).toBe('missing')
  })

  it('terminates on parent cycles', () => {
    const parents = new Map<string, string | null>([
      ['a', 'b'],
      ['b', 'a'],
    ])
    expect(resolveRootSessionIdFromParents('a', parents)).toBe('a')
    expect(resolveRootSessionIdFromParents('b', parents)).toBe('b')
  })
})

describe('collectActiveRootSessionIds', () => {
  it('collects roots of busy sessions and excludes idle sessions', () => {
    const parents = new Map<string, string | null>([
      ['root', null],
      ['child', 'root'],
      ['grandchild', 'child'],
      ['idle-root', null],
    ])
    const active = collectActiveRootSessionIds({
      statuses: new Map([
        ['grandchild', { type: 'busy' }],
        ['idle-root', { type: 'idle' }],
      ]),
      runningShells: new Map(),
      pendingPermissionSessionIDs: [],
      pendingFormSessionIDs: [],
      parents,
    })
    expect([...active]).toEqual(['root'])
  })

  it('collects roots from running shells', () => {
    const parents = new Map<string, string | null>([
      ['root', null],
      ['child', 'root'],
    ])
    const active = collectActiveRootSessionIds({
      statuses: new Map(),
      runningShells: new Map([['shell-1', { sessionID: 'child' }]]),
      pendingPermissionSessionIDs: [],
      pendingFormSessionIDs: [],
      parents,
    })
    expect([...active]).toEqual(['root'])
  })

  it('collects roots from pending permissions and forms', () => {
    const parents = new Map<string, string | null>([
      ['root-1', null],
      ['child-1', 'root-1'],
      ['root-2', null],
      ['child-2', 'root-2'],
    ])
    const active = collectActiveRootSessionIds({
      statuses: new Map(),
      runningShells: new Map(),
      pendingPermissionSessionIDs: ['child-1'],
      pendingFormSessionIDs: ['child-2'],
      parents,
    })
    expect([...active].sort()).toEqual(['root-1', 'root-2'])
  })

  it('returns no roots when everything is idle', () => {
    const parents = new Map<string, string | null>([
      ['root', null],
      ['child', 'root'],
    ])
    const active = collectActiveRootSessionIds({
      statuses: new Map([
        ['root', { type: 'idle' }],
        ['child', { type: 'idle' }],
      ]),
      runningShells: new Map(),
      pendingPermissionSessionIDs: [],
      pendingFormSessionIDs: [],
      parents,
    })
    expect(active.size).toBe(0)
  })
})

describe('matchesWildcard', () => {
  it('matches case-insensitively with zero or more wildcard characters', () => {
    expect(matchesWildcard('pmd-Validator', 'PMD-*')).toBe(true)
    expect(matchesWildcard('build', 'pmd-*')).toBe(false)
    expect(matchesWildcard('code-loop', '*-loop')).toBe(true)
    expect(matchesWildcard('loop', '*')).toBe(true)
    expect(matchesWildcard('', '*')).toBe(true)
    expect(matchesWildcard('abc', 'a*c')).toBe(true)
    expect(matchesWildcard('abc', 'a*b')).toBe(false)
  })
})

describe('parsePopupFilterPatterns', () => {
  it('splits on commas and newlines, trims, drops empties, and dedupes case-insensitively', () => {
    expect(parsePopupFilterPatterns(' Loop: , audit:,\nLOOP:\n\nloop:, , plan')).toEqual([
      'Loop:',
      'audit:',
      'plan',
    ])
    expect(parsePopupFilterPatterns('')).toEqual([])
  })
})

describe('isAutomatedBackgroundSession', () => {
  it('excludes generic automation metadata', () => {
    expect(isAutomatedBackgroundSession({ metadata: { automation: 'nightly' } })).toBe(true)
    expect(isAutomatedBackgroundSession({ metadata: { unattended: true } })).toBe(true)
    expect(isAutomatedBackgroundSession({ metadata: { unattended: false } })).toBe(false)
  })

  it('excludes walkthrough helper titles', () => {
    expect(isAutomatedBackgroundSession({ title: 'Walkthrough · refactor' })).toBe(true)
  })

  it('excludes sessions using collected hidden agent and subagent ids', () => {
    const excluded = collectExcludedAutomatedAgentIds([
      { id: 'internal', name: 'Internal', mode: 'primary', hidden: true },
      { id: 'helper', name: 'Helper', mode: 'subagent', hidden: false },
    ])
    const options = { excludedAgentIds: excluded }
    expect(isAutomatedBackgroundSession({ agent: 'internal' }, options)).toBe(true)
    expect(isAutomatedBackgroundSession({ agent: 'helper' }, options)).toBe(true)
    expect(isAutomatedBackgroundSession({ agent: 'build' }, options)).toBe(false)
  })

  it('does not exclude third-party plugin sessions without custom filters', () => {
    expect(isAutomatedBackgroundSession({ title: 'Loop: ship-feature (1/3)' })).toBe(false)
    expect(isAutomatedBackgroundSession({ title: 'audit: nightly check' })).toBe(false)
    expect(isAutomatedBackgroundSession({ agent: 'pmd-validator' })).toBe(false)
    expect(isAutomatedBackgroundSession({ agent: 'code-loop' })).toBe(false)
    expect(
      isAutomatedBackgroundSession({ metadata: { 'projectmd.closer': { taskId: 't1' } } }),
    ).toBe(false)
  })

  it('applies custom title prefix filters with plain and wildcard patterns', () => {
    expect(
      isAutomatedBackgroundSession(
        { title: '  audit: nightly check' },
        { filters: { titlePrefixes: ['AUDIT:'] } },
      ),
    ).toBe(true)
    expect(
      isAutomatedBackgroundSession(
        { title: 'Loop: ship-feature (1/3)' },
        { filters: { titlePrefixes: ['Loop:*'] } },
      ),
    ).toBe(true)
    expect(
      isAutomatedBackgroundSession(
        { title: 'Regular work' },
        { filters: { titlePrefixes: ['Loop:*'] } },
      ),
    ).toBe(false)
  })

  it('applies custom agent filters with exact and wildcard patterns', () => {
    expect(
      isAutomatedBackgroundSession(
        { agent: 'pmd-validator' },
        { filters: { agents: ['pmd-validator'] } },
      ),
    ).toBe(true)
    expect(
      isAutomatedBackgroundSession(
        { agent: 'pmd-closer' },
        { filters: { agents: ['pmd-*'] } },
      ),
    ).toBe(true)
    expect(
      isAutomatedBackgroundSession(
        { agent: 'code-loop' },
        { filters: { agents: ['*-loop'] } },
      ),
    ).toBe(true)
    expect(
      isAutomatedBackgroundSession(
        { agent: 'build' },
        { filters: { agents: ['pmd-*', '*-loop'] } },
      ),
    ).toBe(false)
  })

  it('applies custom metadata key filters with exact, trailing dot, and wildcard patterns', () => {
    expect(
      isAutomatedBackgroundSession(
        { metadata: { 'projectmd.closer': { taskId: 't1' } } },
        { filters: { metadataKeys: ['projectmd.closer'] } },
      ),
    ).toBe(true)
    expect(
      isAutomatedBackgroundSession(
        { metadata: { 'projectmd.modelChain': 'default' } },
        { filters: { metadataKeys: ['projectmd.'] } },
      ),
    ).toBe(true)
    expect(
      isAutomatedBackgroundSession(
        { metadata: { 'myplugin.task': '1' } },
        { filters: { metadataKeys: ['myplugin.*'] } },
      ),
    ).toBe(true)
    expect(
      isAutomatedBackgroundSession(
        { metadata: { source: 'web' } },
        { filters: { metadataKeys: ['projectmd.*', 'myplugin.*'] } },
      ),
    ).toBe(false)
  })

  it('keeps regular interactive sessions', () => {
    expect(isAutomatedBackgroundSession({})).toBe(false)
    expect(
      isAutomatedBackgroundSession({
        agent: 'build',
        title: 'Fix toolbar spacing',
        metadata: { source: 'web' },
      }),
    ).toBe(false)
  })
})

describe('collectExcludedAutomatedAgentIds', () => {
  it('collects hidden primary agents and subagents', () => {
    const excluded = collectExcludedAutomatedAgentIds([
      { id: 'internal', name: 'Internal', mode: 'primary', hidden: true },
      { id: 'helper', name: 'Helper', mode: 'subagent', hidden: false },
      { id: 'build', name: 'Build', mode: 'primary', hidden: false },
    ])
    expect([...excluded].sort()).toEqual(['Internal', 'helper', 'Helper', 'internal'].sort())
    expect(excluded.has('build')).toBe(false)
  })

  it('handles empty input', () => {
    expect(collectExcludedAutomatedAgentIds(undefined).size).toBe(0)
    expect(collectExcludedAutomatedAgentIds([]).size).toBe(0)
  })
})

describe('isPopupSurfaceReady', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    Reflect.deleteProperty(document, 'visibilityState')
  })

  it('is ready by default', () => {
    expect(isPopupSurfaceReady()).toBe(true)
    expect(isPopupSurfaceReady({ doc: document })).toBe(true)
  })

  it('is blocked when the document is hidden', () => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    })
    expect(isPopupSurfaceReady({ doc: document })).toBe(false)
  })

  it('is blocked when a dialog is open', () => {
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.appendChild(dialog)
    expect(isPopupSurfaceReady({ doc: document })).toBe(false)

    dialog.setAttribute('role', 'alertdialog')
    expect(isPopupSurfaceReady({ doc: document })).toBe(false)
  })

  it('ignores dialogs that are closing', () => {
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('data-state', 'closed')
    document.body.appendChild(dialog)
    expect(isPopupSurfaceReady({ doc: document })).toBe(true)

    dialog.setAttribute('data-state', 'open')
    expect(isPopupSurfaceReady({ doc: document })).toBe(false)

    dialog.removeAttribute('data-state')
    expect(isPopupSurfaceReady({ doc: document })).toBe(false)
  })

  it('is blocked when voice mode is active or voice UI is mounted', () => {
    expect(isPopupSurfaceReady({ doc: document, voiceActive: true })).toBe(false)

    const orb = document.createElement('div')
    orb.setAttribute('data-testid', 'floating-voice-orb')
    document.body.appendChild(orb)
    expect(isPopupSurfaceReady({ doc: document })).toBe(false)
    orb.remove()

    const bar = document.createElement('div')
    bar.setAttribute('data-testid', 'dictation-scope-bar')
    document.body.appendChild(bar)
    expect(isPopupSurfaceReady({ doc: document })).toBe(false)
  })

  it('checks textarea content and blocks empty textareas on mobile', () => {
    const textarea = document.createElement('textarea')
    document.body.appendChild(textarea)
    textarea.focus()
    expect(isPopupSurfaceReady({ doc: document })).toBe(true)
    expect(isPopupSurfaceReady({ doc: document, isMobile: true })).toBe(false)

    textarea.value = '   \n '
    expect(isPopupSurfaceReady({ doc: document })).toBe(true)
    expect(isPopupSurfaceReady({ doc: document, isMobile: true })).toBe(false)

    textarea.value = 'hello'
    expect(isPopupSurfaceReady({ doc: document })).toBe(false)
  })

  it('checks text inputs and ignores non-text input types', () => {
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.focus()
    expect(isPopupSurfaceReady({ doc: document })).toBe(true)
    expect(isPopupSurfaceReady({ doc: document, isMobile: true })).toBe(false)

    input.value = 'draft'
    expect(isPopupSurfaceReady({ doc: document })).toBe(false)

    input.value = '  '
    expect(isPopupSurfaceReady({ doc: document })).toBe(true)
    expect(isPopupSurfaceReady({ doc: document, isMobile: true })).toBe(false)

    for (const type of [
      'button',
      'checkbox',
      'radio',
      'submit',
      'reset',
      'file',
      'image',
      'range',
      'color',
    ]) {
      input.type = type
      if (type !== 'file') input.value = 'draft'
      expect(isPopupSurfaceReady({ doc: document })).toBe(true)
      expect(isPopupSurfaceReady({ doc: document, isMobile: true })).toBe(true)
    }
  })

  it('checks contenteditable elements and blocks empty ones on mobile', () => {
    const editable = document.createElement('div')
    editable.tabIndex = -1
    Object.defineProperty(editable, 'isContentEditable', {
      configurable: true,
      get: () => true,
    })
    document.body.appendChild(editable)
    editable.focus()
    expect(isPopupSurfaceReady({ doc: document })).toBe(true)
    expect(isPopupSurfaceReady({ doc: document, isMobile: true })).toBe(false)

    editable.textContent = '   '
    expect(isPopupSurfaceReady({ doc: document })).toBe(true)
    expect(isPopupSurfaceReady({ doc: document, isMobile: true })).toBe(false)

    editable.textContent = 'typing'
    expect(isPopupSurfaceReady({ doc: document })).toBe(false)
  })
})

describe('createBackgroundSessionPopupQueue', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('prioritizes permissions and forms over finished sessions', () => {
    const h = createHarness()
    h.state.surfaceReady = false

    h.queue.onExecutionFinished('root-1', 'server-1')
    h.advance(1500)
    expect(h.queue.getActive()).toBeNull()
    expect(h.blocked).toHaveLength(1)
    expect(h.blocked[0]).toMatchObject({ kind: 'finished', rootID: 'root-1' })

    h.queue.syncPending([permission('p1', 's1')], [form('f1', 's1')])
    h.state.surfaceReady = true
    h.queue.refresh()

    expect(h.queue.getActive()).toMatchObject({
      kind: 'permission',
      id: 'p1',
      moreCount: 2,
    })

    h.queue.dismissActive()
    expect(h.queue.getActive()).toMatchObject({
      kind: 'form',
      id: 'f1',
      moreCount: 1,
    })

    h.queue.dismissActive()
    expect(h.queue.getActive()).toMatchObject({
      kind: 'finished',
      rootID: 'root-1',
      moreCount: 0,
    })

    h.queue.dismissActive()
    expect(h.queue.getActive()).toBeNull()
  })

  it('waits for the quiet period before presenting a finished session', () => {
    const h = createHarness()

    h.queue.onExecutionFinished('root-1', 'server-1')
    expect(h.queue.getActive()).toBeNull()

    h.advance(1000)
    expect(h.queue.getActive()).toBeNull()

    h.advance(500)
    expect(h.queue.getActive()).toMatchObject({
      kind: 'finished',
      rootID: 'root-1',
      key: 'finished:server-1:root-1',
    })
  })

  it('resets quiet state while the session family is active', () => {
    const h = createHarness()
    h.state.activeRoots.add('root-1')

    h.queue.onExecutionFinished('root-1', 'server-1')
    h.advance(5000)
    expect(h.queue.getActive()).toBeNull()

    h.state.activeRoots.delete('root-1')
    h.queue.refresh()
    h.advance(1000)
    expect(h.queue.getActive()).toBeNull()

    h.advance(500)
    expect(h.queue.getActive()).toMatchObject({ kind: 'finished', rootID: 'root-1' })
  })

  it('does not read active roots when only permissions and forms are queued', () => {
    const h = createHarness()

    h.queue.syncPending([permission('p1', 's1')], [form('f1', 's2')])
    h.queue.refresh()
    h.queue.dismissActive()
    h.queue.refresh()
    expect(h.state.activeRootCalls).toBe(0)
  })

  it('reads active roots once per refresh with multiple finished items queued', () => {
    const h = createHarness()
    h.state.surfaceReady = false

    h.queue.onExecutionFinished('root-1', 'server-1')
    h.queue.onExecutionFinished('root-2', 'server-1')
    h.state.activeRootCalls = 0
    h.queue.refresh()
    expect(h.state.activeRootCalls).toBe(1)

    h.advance(500)
    expect(h.state.activeRootCalls).toBe(2)
  })

  it('upserting a finished session resets the quiet timer and error', () => {
    const h = createHarness()

    h.queue.onExecutionFinished('root-1', 'server-1', 'boom')
    h.advance(500)
    h.queue.onExecutionFinished('root-1', 'server-1')

    h.advance(1000)
    expect(h.queue.getActive()).toBeNull()

    h.advance(500)
    expect(h.queue.getActive()).toMatchObject({ kind: 'finished', rootID: 'root-1' })
    expect(h.queue.getActive()).not.toHaveProperty('error')
  })

  it('resets quiet state and clears errors on execution start', () => {
    const h = createHarness()
    h.state.surfaceReady = false

    h.queue.onExecutionFinished('root-1', 'server-1', 'boom')
    h.advance(1500)
    expect(h.blocked).toHaveLength(1)

    h.queue.onExecutionStarted('root-1')
    h.state.surfaceReady = true
    h.queue.refresh()
    expect(h.queue.getActive()).toBeNull()

    h.advance(1000)
    expect(h.queue.getActive()).toBeNull()

    h.advance(500)
    expect(h.queue.getActive()).toMatchObject({ kind: 'finished', rootID: 'root-1' })
    expect(h.queue.getActive()).not.toHaveProperty('error')
  })

  it('ignores child session completion and triggers for root sessions', () => {
    const h = createHarness()
    h.state.parents.set('root-1', null)
    h.state.parents.set('child-1', 'root-1')

    h.queue.onExecutionFinished('child-1', 'server-1')
    h.advance(5000)
    expect(h.queue.getActive()).toBeNull()
    expect(h.blocked).toHaveLength(0)

    h.queue.onExecutionFinished('root-1', 'server-1')
    h.advance(1500)
    expect(h.queue.getActive()).toMatchObject({ kind: 'finished', rootID: 'root-1' })
  })

  it('removes queued finished items when execution is interrupted', () => {
    const h = createHarness()
    h.state.surfaceReady = false

    h.queue.onExecutionFinished('root-1', 'server-1')
    h.advance(1500)
    h.queue.onExecutionInterrupted('root-1')
    h.state.surfaceReady = true
    h.queue.refresh()

    expect(h.queue.getActive()).toBeNull()
    h.advance(5000)
    expect(h.queue.getActive()).toBeNull()
  })

  it('updates moreCount when a queued finished item is interrupted', () => {
    const h = createHarness()
    h.state.surfaceReady = false

    h.queue.syncPending([permission('p1', 's1')], [])
    h.queue.onExecutionFinished('root-1', 'server-1')
    h.advance(1500)
    h.state.surfaceReady = true
    h.queue.refresh()
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1', moreCount: 1 })

    h.queue.onExecutionInterrupted('root-1')
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1', moreCount: 0 })
    expect(h.changes.at(-1)).toMatchObject({ active: { moreCount: 0 } })
  })

  it('ignores child session interrupts', () => {
    const h = createHarness()
    h.state.parents.set('root-1', null)
    h.state.parents.set('child-1', 'root-1')
    h.state.surfaceReady = false

    h.queue.syncPending([permission('p1', 's1')], [])
    h.queue.onExecutionFinished('root-1', 'server-1')
    h.advance(1500)
    h.queue.onExecutionInterrupted('child-1')
    h.state.surfaceReady = true
    h.queue.refresh()
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1', moreCount: 1 })
  })

  it('dismisses pending items without re-popping and advances to the next item', () => {
    const h = createHarness()

    h.queue.syncPending([permission('p1', 's1'), permission('p2', 's1')], [])
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1', moreCount: 1 })

    h.queue.dismissActive()
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p2', moreCount: 0 })

    h.queue.syncPending([permission('p1', 's1'), permission('p2', 's1')], [])
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p2' })

    h.queue.dismissActive()
    expect(h.queue.getActive()).toBeNull()

    h.queue.syncPending([permission('p1', 's1'), permission('p2', 's1')], [])
    expect(h.queue.getActive()).toBeNull()
  })

  it('drops dismissed keys once they leave the live list', () => {
    const h = createHarness()

    h.queue.syncPending([permission('p1', 's1')], [])
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1' })
    h.queue.dismissActive()
    expect(h.queue.getActive()).toBeNull()

    h.queue.syncPending([], [])
    h.queue.syncPending([permission('p1', 's1')], [])
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1' })
  })

  it('completeActive closes without dismissing so a later sync can present again', () => {
    const h = createHarness()

    h.queue.syncPending([permission('p1', 's1')], [])
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1' })

    h.queue.completeActive('permission:p1')
    expect(h.queue.getActive()).toBeNull()

    h.queue.syncPending([permission('p1', 's1')], [])
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1' })
  })

  it('ignores completeActive for a popup that is no longer active', () => {
    const h = createHarness()

    h.queue.syncPending([permission('p1', 's1'), permission('p2', 's1')], [])
    expect(h.queue.getActive()).toMatchObject({ key: 'permission:p1' })

    h.queue.dismissActive()
    expect(h.queue.getActive()).toMatchObject({ key: 'permission:p2' })

    h.queue.completeActive('permission:p1')
    expect(h.queue.getActive()).toMatchObject({ key: 'permission:p2' })

    h.queue.completeActive('permission:p2')
    expect(h.queue.getActive()).toBeNull()
  })

  it('auto-closes active permission and form popups removed from syncPending', () => {
    const h = createHarness()

    h.queue.syncPending([permission('p1', 's1')], [])
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1' })
    h.queue.syncPending([], [])
    expect(h.queue.getActive()).toBeNull()
    expect(h.changes.at(-1)).toEqual({ active: null, count: 0 })

    h.queue.syncPending([], [form('f1', 's2')])
    expect(h.queue.getActive()).toMatchObject({ kind: 'form', id: 'f1' })
    h.queue.syncPending([], [])
    expect(h.queue.getActive()).toBeNull()
  })

  it('updates stored permission and form objects on syncPending', () => {
    const h = createHarness()

    h.queue.syncPending([permission('p1', 's1', 'server-1', { message: 'v1' })], [])
    h.queue.syncPending([permission('p1', 's1', 'server-1', { message: 'v2' })], [])
    const active = h.queue.getActive()
    expect(active?.kind).toBe('permission')
    if (active?.kind === 'permission') {
      expect(active.permission.message).toBe('v2')
    }
    expect(h.changes.length).toBeGreaterThanOrEqual(2)
  })

  it('refreshes rootID when ancestry resolves later', () => {
    const h = createHarness()

    h.queue.syncPending([permission('p1', 'child-1')], [])
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', rootID: 'child-1' })

    h.state.parents.set('root-1', null)
    h.state.parents.set('child-1', 'root-1')
    h.queue.refresh()
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', rootID: 'root-1' })
  })

  it('prunes queued items and closes active popup when the session is viewed', () => {
    const h = createHarness()
    h.state.surfaceReady = false

    h.queue.syncPending([permission('p1', 's1'), permission('p2', 's2')], [])
    h.advance(500)
    h.state.viewed.add('s1')
    h.queue.refresh()
    h.state.surfaceReady = true
    h.queue.refresh()
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p2' })

    h.state.viewed.add('s2')
    h.queue.refresh()
    expect(h.queue.getActive()).toBeNull()
  })

  it('closes the active popup when navigating to its viewed session', () => {
    const h = createHarness()

    h.queue.syncPending([permission('p1', 's1')], [])
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1' })
    h.state.viewed.add('s1')
    h.queue.refresh()
    expect(h.queue.getActive()).toBeNull()
    expect(h.changes.at(-1)).toEqual({ active: null, count: 0 })
  })

  it('suppresses muted sessions and finished notifications for muted roots', () => {
    const h = createHarness()
    h.state.muted.add('server-1|s1')

    h.queue.syncPending([permission('p1', 's1')], [])
    expect(h.queue.getActive()).toBeNull()
    expect(h.blocked).toHaveLength(0)

    h.queue.onExecutionFinished('s1', 'server-1')
    h.advance(5000)
    expect(h.queue.getActive()).toBeNull()
  })

  it('clears queue and closes active popup when disabled, then resumes when re-enabled', () => {
    const h = createHarness()

    h.queue.syncPending([permission('p1', 's1'), permission('p2', 's1')], [])
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1' })

    h.state.enabled = false
    h.queue.refresh()
    expect(h.queue.getActive()).toBeNull()
    expect(h.changes.at(-1)).toEqual({ active: null, count: 0 })

    h.queue.syncPending([permission('p1', 's1'), permission('p2', 's1')], [])
    expect(h.queue.getActive()).toBeNull()

    h.state.enabled = true
    h.queue.syncPending([permission('p1', 's1')], [])
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1' })
  })

  it('notifies blocked ready items once and opens when the surface becomes ready', () => {
    const h = createHarness()
    h.state.surfaceReady = false

    h.queue.syncPending([permission('p1', 's1')], [])
    expect(h.queue.getActive()).toBeNull()
    expect(h.blocked).toHaveLength(1)
    expect(h.blocked[0]).toMatchObject({ kind: 'permission', id: 'p1' })

    h.queue.refresh()
    h.advance(1000)
    expect(h.blocked).toHaveLength(1)

    h.state.surfaceReady = true
    h.queue.refresh()
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1' })
    expect(h.blocked).toHaveLength(1)
  })

  it('defers blocked notifications until canNotifyBlocked allows it', () => {
    const h = createHarness()
    h.state.surfaceReady = false
    h.state.canNotifyBlocked = false

    h.queue.syncPending([permission('p1', 's1')], [])
    h.queue.refresh()
    h.advance(1000)
    expect(h.blocked).toHaveLength(0)

    h.state.canNotifyBlocked = true
    h.queue.refresh()
    expect(h.blocked).toHaveLength(1)

    h.queue.refresh()
    expect(h.blocked).toHaveLength(1)
  })

  it('notifies blocked finished sessions once, after the quiet period', () => {
    const h = createHarness()
    h.state.surfaceReady = false

    h.queue.onExecutionFinished('root-1', 'server-1')
    h.advance(1000)
    expect(h.blocked).toHaveLength(0)

    h.advance(500)
    expect(h.blocked).toHaveLength(1)
    expect(h.blocked[0]).toMatchObject({ kind: 'finished', rootID: 'root-1' })

    h.queue.refresh()
    h.advance(1000)
    expect(h.blocked).toHaveLength(1)

    h.state.surfaceReady = true
    h.queue.refresh()
    expect(h.queue.getActive()).toMatchObject({ kind: 'finished', rootID: 'root-1' })
  })

  it('openNow opens immediately even when the surface is blocked and does not clobber active', () => {
    const h = createHarness()
    h.state.surfaceReady = false

    h.queue.syncPending([permission('p1', 's1'), permission('p2', 's1')], [])
    h.queue.openNow('permission:p1')
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1', moreCount: 1 })

    h.queue.openNow('permission:p2')
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1' })
  })

  it('openNow can open an unready finished item directly', () => {
    const h = createHarness()
    h.state.surfaceReady = false

    h.queue.onExecutionFinished('root-1', 'server-1')
    h.queue.openNow('finished:server-1:root-1')
    expect(h.queue.getActive()).toMatchObject({ kind: 'finished', rootID: 'root-1' })
  })

  it('openNow does nothing for unknown or ineligible items or when disabled', () => {
    const h = createHarness()
    h.state.surfaceReady = false

    h.queue.syncPending([permission('p1', 's1')], [])
    h.queue.dismissActive()
    h.queue.openNow('permission:missing')
    expect(h.queue.getActive()).toBeNull()

    h.state.enabled = false
    h.queue.openNow('permission:p1')
    expect(h.queue.getActive()).toBeNull()
  })

  it('removes queued and active items when a session is deleted', () => {
    const h = createHarness()
    h.state.surfaceReady = false
    h.state.parents.set('root-1', null)
    h.state.parents.set('child-1', 'root-1')

    h.queue.onExecutionFinished('root-1', 'server-1')
    h.queue.syncPending([permission('p1', 'child-1')], [])
    h.queue.onSessionDeleted('root-1')
    h.state.surfaceReady = true
    h.queue.refresh()
    expect(h.queue.getActive()).toBeNull()

    h.queue.syncPending([permission('p2', 's2')], [])
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p2' })
    h.queue.onSessionDeleted('s2')
    expect(h.queue.getActive()).toBeNull()
    expect(h.changes.at(-1)).toEqual({ active: null, count: 0 })
  })

  it('ignores deletion of unrelated sessions', () => {
    const h = createHarness()

    h.queue.syncPending([permission('p1', 's1')], [])
    h.queue.onSessionDeleted('other')
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1' })
  })

  it('ignores completion events for deleted sessions', () => {
    const h = createHarness()

    h.queue.onSessionDeleted('root-1')
    h.queue.onExecutionFinished('root-1', 'server-1')
    h.advance(5000)

    expect(h.queue.getActive()).toBeNull()
    expect(h.blocked).toHaveLength(0)
  })

  it('dispose stops timers and clears state', () => {
    const h = createHarness()

    h.queue.syncPending([permission('p1', 's1'), permission('p2', 's1')], [])
    expect(h.queue.getActive()).toMatchObject({ kind: 'permission', id: 'p1' })
    const changeCount = h.changes.length

    h.queue.dispose()
    expect(h.queue.getActive()).toBeNull()
    h.advance(5000)
    expect(h.changes).toHaveLength(changeCount)

    h.queue.syncPending([permission('p3', 's3')], [])
    h.queue.onExecutionFinished('root-1', 'server-1')
    h.queue.refresh()
    expect(h.queue.getActive()).toBeNull()
  })
})
