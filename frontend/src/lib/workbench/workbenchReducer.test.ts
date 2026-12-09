import { describe, expect, it } from 'vitest'
import {
  WORKBENCH_DOCK_DEFAULT_HEIGHT,
  WORKBENCH_DOCK_MIN_HEIGHT,
  WORKBENCH_MIN_WIDTH,
  type WindowRect,
} from './workbenchGeometry'
import {
  createInitialWorkbenchState,
  findMatchingTab,
  floatingStackIndex,
  frontmostFloatingId,
  resolvePaneLayout,
  workbenchReducer,
  workbenchTabKind,
  type WorkbenchAction,
  type WorkbenchState,
  type WorkbenchTab,
  type WorkbenchTabInput,
} from './workbenchReducer'

const viewport = { width: 1200, height: 800 }

function input(overrides: Partial<WorkbenchTabInput> = {}): WorkbenchTabInput {
  return {
    title: 'Chat',
    projectLabel: 'Project',
    serverId: 'local',
    directory: '/tmp/project',
    sessionId: 'ses-1',
    ...overrides,
  }
}

function dispatch(state: WorkbenchState, action: WorkbenchAction): WorkbenchState {
  return workbenchReducer(state, action)
}

function open(
  state: WorkbenchState,
  tabInput: WorkbenchTabInput,
  placement: 'docked' | 'floating',
): WorkbenchState {
  return dispatch(state, { type: 'open', input: tabInput, placement, viewport })
}

function tabBySession(state: WorkbenchState, sessionId: string) {
  const tab = state.tabs.find((candidate) => candidate.sessionId === sessionId)
  if (tab === undefined) throw new Error(`missing tab ${sessionId}`)
  return tab
}

describe('createInitialWorkbenchState', () => {
  it('starts empty with the default dock height', () => {
    expect(createInitialWorkbenchState()).toEqual({
      tabs: [],
      activeDockedTabId: null,
      floatingOrder: [],
      dockExpanded: false,
      dockMaximized: false,
      dockHeight: WORKBENCH_DOCK_DEFAULT_HEIGHT,
      nextTabSeq: 1,
    })
  })

  it('accepts an initial dock height', () => {
    expect(createInitialWorkbenchState(200).dockHeight).toBe(200)
  })
})

describe('tab helpers', () => {
  it('classifies chat, terminal and paired tabs', () => {
    const state = open(
      createInitialWorkbenchState(),
      input({ sessionId: 'ses-1', terminalTarget: { kind: 'repo', repoId: 1 } }),
      'docked',
    )
    const paired = state.tabs[0]

    expect(workbenchTabKind(paired)).toBe('paired')
    expect(workbenchTabKind({ ...paired, terminalTarget: undefined })).toBe('chat')
    expect(workbenchTabKind({ ...paired, sessionId: undefined })).toBe('terminal')
    expect(resolvePaneLayout({ ...paired, paneLayout: 'terminal' })).toBe('terminal')
    expect(resolvePaneLayout({ ...paired, sessionId: undefined })).toBe('terminal')
    expect(resolvePaneLayout({ ...paired, terminalTarget: undefined })).toBe('chat')
  })

  it('reports the frontmost floating tab and its stack index', () => {
    let state = createInitialWorkbenchState()
    state = open(state, input({ sessionId: 'ses-a' }), 'floating')
    state = open(state, input({ sessionId: 'ses-b' }), 'floating')

    expect(frontmostFloatingId(state)).toBe(tabBySession(state, 'ses-b').id)
    expect(floatingStackIndex(state, tabBySession(state, 'ses-a').id)).toBe(0)
    expect(floatingStackIndex(state, 'missing')).toBe(-1)
  })

  it('matches a terminal-only tab by target key and directory', () => {
    const state = open(
      createInitialWorkbenchState(),
      input({ sessionId: undefined, terminalTarget: { kind: 'repo', repoId: 3 } }),
      'docked',
    )

    expect(
      findMatchingTab(state, {
        title: 'Terminal',
        projectLabel: 'Project',
        serverId: 'local',
        directory: '/tmp/project',
        terminalTarget: { kind: 'repo', repoId: 3 },
      }),
    ).toBe(state.tabs[0])

    expect(
      findMatchingTab(state, {
        title: 'Terminal',
        projectLabel: 'Project',
        serverId: 'local',
        directory: '/tmp/other',
        terminalTarget: { kind: 'repo', repoId: 3 },
      }),
    ).toBeNull()
  })

  it('matches a session only on the same server', () => {
    const state = open(createInitialWorkbenchState(), input({ sessionId: 'ses-1' }), 'docked')

    expect(findMatchingTab(state, input({ sessionId: 'ses-1' }))).toBe(state.tabs[0])
    expect(findMatchingTab(state, input({ sessionId: 'ses-1', serverId: 'remote' }))).toBeNull()
  })
})

describe('open', () => {
  it('creates a docked tab, activates it and expands the dock', () => {
    const state = open(createInitialWorkbenchState(), input(), 'docked')
    const tab = state.tabs[0]

    expect(tab).toMatchObject({
      id: 'wb-1',
      title: 'Chat',
      paneLayout: 'chat',
      mode: 'docked',
      maximized: false,
    })
    expect(state.activeDockedTabId).toBe(tab.id)
    expect(state.dockExpanded).toBe(true)
    expect(state.nextTabSeq).toBe(2)
  })

  it('creates a floating tab with a cascaded rect and stack entry', () => {
    const state = open(createInitialWorkbenchState(), input(), 'floating')
    const tab = state.tabs[0]

    expect(tab.mode).toBe('floating')
    expect(tab.floatingRect).toEqual({ x: 64, y: 48, width: 720, height: 480 })
    expect(state.floatingOrder).toEqual([tab.id])
  })

  it('starts a paired tab in split layout', () => {
    const state = open(
      createInitialWorkbenchState(),
      input({ terminalTarget: { kind: 'repo', repoId: 1 } }),
      'docked',
    )

    expect(workbenchTabKind(state.tabs[0])).toBe('paired')
    expect(state.tabs[0].paneLayout).toBe('split')
  })

  it('reuses an existing docked tab instead of duplicating it', () => {
    let state = open(createInitialWorkbenchState(), input(), 'docked')
    state = open(state, input(), 'docked')

    expect(state.tabs).toHaveLength(1)
    expect(state.nextTabSeq).toBe(2)
    expect(state.activeDockedTabId).toBe(state.tabs[0].id)
  })

  it('raises an existing floating tab instead of duplicating it', () => {
    let state = open(createInitialWorkbenchState(), input({ sessionId: 'ses-a' }), 'floating')
    state = open(state, input({ sessionId: 'ses-b' }), 'floating')
    state = open(state, input({ sessionId: 'ses-a' }), 'floating')

    expect(state.tabs).toHaveLength(2)
    expect(state.floatingOrder).toEqual([
      tabBySession(state, 'ses-b').id,
      tabBySession(state, 'ses-a').id,
    ])
  })

  it('floats an existing docked tab when opened as floating', () => {
    let state = open(createInitialWorkbenchState(), input(), 'docked')
    state = open(state, input(), 'floating')

    expect(state.tabs).toHaveLength(1)
    expect(state.tabs[0].mode).toBe('floating')
    expect(state.dockExpanded).toBe(false)
  })

  it('raises an existing floating tab when opened as docked', () => {
    let state = open(createInitialWorkbenchState(), input({ sessionId: 'ses-docked' }), 'docked')
    state = open(state, input({ sessionId: 'ses-float-a' }), 'floating')
    state = open(state, input({ sessionId: 'ses-float-b' }), 'floating')

    const activeDockedTabId = state.activeDockedTabId
    const dockExpanded = state.dockExpanded

    state = open(state, input({ sessionId: 'ses-float-a' }), 'docked')

    expect(state.tabs).toHaveLength(3)
    expect(tabBySession(state, 'ses-float-a').mode).toBe('floating')
    expect(state.floatingOrder).toEqual([
      tabBySession(state, 'ses-float-b').id,
      tabBySession(state, 'ses-float-a').id,
    ])
    expect(state.activeDockedTabId).toBe(activeDockedTabId)
    expect(state.dockExpanded).toBe(dockExpanded)
  })

  it('applies the requested terminal and title to a reused terminal-only tab', () => {
    const terminalTarget = { kind: 'repo' as const, repoId: 1 }
    let state = open(
      createInitialWorkbenchState(),
      input({ sessionId: undefined, terminalTarget, terminalId: 'pty-1', title: 'Terminal' }),
      'docked',
    )
    state = open(
      state,
      input({ sessionId: undefined, terminalTarget, terminalId: 'pty-2', title: 'Picked terminal' }),
      'docked',
    )

    expect(state.tabs).toHaveLength(1)
    expect(state.tabs[0].terminalId).toBe('pty-2')
    expect(state.tabs[0].title).toBe('Picked terminal')
  })

  it('upgrades a reused chat tab to a paired tab with split layout', () => {
    let state = open(createInitialWorkbenchState(), input({ sessionId: 'ses-1' }), 'floating')
    state = open(
      state,
      input({ sessionId: 'ses-1', terminalTarget: { kind: 'repo', repoId: 1 } }),
      'floating',
    )

    expect(state.tabs).toHaveLength(1)
    expect(workbenchTabKind(state.tabs[0])).toBe('paired')
    expect(state.tabs[0].paneLayout).toBe('split')
  })
})

describe('activate', () => {
  it('floats a docked tab while collapsed and minimizes the previous frontmost window', () => {
    let state = createInitialWorkbenchState()
    state = open(state, input({ sessionId: 'ses-a' }), 'floating')
    state = open(state, input({ sessionId: 'ses-b' }), 'docked')
    state = dispatch(state, { type: 'setDockExpanded', expanded: false })

    const docked = tabBySession(state, 'ses-b')
    state = dispatch(state, { type: 'activate', id: docked.id, viewport })

    expect(tabBySession(state, 'ses-b').mode).toBe('floating')
    expect(tabBySession(state, 'ses-a').mode).toBe('docked')
    expect(state.dockExpanded).toBe(false)
    expect(state.activeDockedTabId).toBe(tabBySession(state, 'ses-a').id)
    expect(state.floatingOrder).toEqual([tabBySession(state, 'ses-b').id])
  })

  it('raises a floating tab while collapsed', () => {
    let state = createInitialWorkbenchState()
    state = open(state, input({ sessionId: 'ses-a' }), 'floating')
    state = open(state, input({ sessionId: 'ses-b' }), 'floating')

    state = dispatch(state, { type: 'activate', id: tabBySession(state, 'ses-a').id, viewport })

    expect(state.floatingOrder).toEqual([
      tabBySession(state, 'ses-b').id,
      tabBySession(state, 'ses-a').id,
    ])
    expect(tabBySession(state, 'ses-a').mode).toBe('floating')
  })

  it('minimizes the frontmost floating tab while collapsed', () => {
    let state = createInitialWorkbenchState()
    state = open(state, input({ sessionId: 'ses-a' }), 'docked')
    state = open(state, input({ sessionId: 'ses-b' }), 'floating')
    state = dispatch(state, { type: 'setDockExpanded', expanded: false })

    const id = tabBySession(state, 'ses-b').id
    const rect = tabBySession(state, 'ses-b').floatingRect
    expect(rect).toBeDefined()
    expect(state.dockExpanded).toBe(false)

    state = dispatch(state, { type: 'activate', id, viewport })

    expect(tabBySession(state, 'ses-b').mode).toBe('docked')
    expect(state.dockExpanded).toBe(false)
    expect(state.floatingOrder).not.toContain(id)
    expect(tabBySession(state, 'ses-b').lastFloatingRect).toEqual(rect)

    state = dispatch(state, { type: 'activate', id, viewport })

    expect(tabBySession(state, 'ses-b').mode).toBe('floating')
    expect(tabBySession(state, 'ses-b').floatingRect).toEqual(rect)
    expect(state.floatingOrder).toEqual([id])
  })

  it('selects a docked tab while expanded', () => {
    let state = createInitialWorkbenchState()
    state = open(state, input({ sessionId: 'ses-a' }), 'docked')
    state = open(state, input({ sessionId: 'ses-b' }), 'docked')

    state = dispatch(state, { type: 'activate', id: tabBySession(state, 'ses-a').id, viewport })

    expect(state.activeDockedTabId).toBe(tabBySession(state, 'ses-a').id)
    expect(state.dockExpanded).toBe(true)
  })

  it('raises a non-frontmost floating tab while expanded', () => {
    let state = createInitialWorkbenchState()
    state = open(state, input({ sessionId: 'ses-a' }), 'floating')
    state = open(state, input({ sessionId: 'ses-b' }), 'floating')
    state = open(state, input({ sessionId: 'ses-c' }), 'docked')

    state = dispatch(state, { type: 'activate', id: tabBySession(state, 'ses-a').id, viewport })

    expect(state.floatingOrder).toEqual([
      tabBySession(state, 'ses-b').id,
      tabBySession(state, 'ses-a').id,
    ])
  })

  it('minimizes the frontmost floating tab while expanded and makes it the active docked tab', () => {
    let state = createInitialWorkbenchState()
    state = open(state, input({ sessionId: 'ses-a' }), 'floating')
    state = open(state, input({ sessionId: 'ses-b' }), 'floating')
    state = open(state, input({ sessionId: 'ses-c' }), 'docked')

    state = dispatch(state, { type: 'activate', id: tabBySession(state, 'ses-b').id, viewport })

    expect(tabBySession(state, 'ses-b').mode).toBe('docked')
    expect(state.activeDockedTabId).toBe(tabBySession(state, 'ses-b').id)
    expect(state.dockExpanded).toBe(true)
    expect(state.floatingOrder).toEqual([tabBySession(state, 'ses-a').id])
  })
})

describe('close', () => {
  it('removes the tab and its stack entry', () => {
    let state = createInitialWorkbenchState()
    state = open(state, input({ sessionId: 'ses-a' }), 'docked')
    state = open(state, input({ sessionId: 'ses-b' }), 'floating')

    state = dispatch(state, { type: 'close', id: tabBySession(state, 'ses-a').id })

    expect(state.tabs).toHaveLength(1)
    expect(state.floatingOrder).toEqual([tabBySession(state, 'ses-b').id])
    expect(state.activeDockedTabId).toBeNull()
    expect(state.dockExpanded).toBe(false)
  })
})

describe('float and dock', () => {
  it('floats a docked tab with an explicit rect', () => {
    let state = open(createInitialWorkbenchState(), input(), 'docked')
    const rect: WindowRect = { x: 10, y: 10, width: 400, height: 300 }

    state = dispatch(state, {
      type: 'float',
      id: state.tabs[0].id,
      viewport,
      rect,
    })

    expect(state.tabs[0].mode).toBe('floating')
    expect(state.tabs[0].floatingRect).toEqual(rect)
    expect(state.floatingOrder).toEqual([state.tabs[0].id])
  })

  it('reuses the last floating rect when floating again', () => {
    let state = open(createInitialWorkbenchState(), input(), 'floating')
    const id = state.tabs[0].id
    state = dispatch(state, {
      type: 'setFloatingRect',
      id,
      rect: { x: 20, y: 30, width: 400, height: 300 },
      viewport,
    })
    state = dispatch(state, { type: 'dock', id })
    state = dispatch(state, { type: 'float', id, viewport })

    expect(state.tabs[0].floatingRect).toMatchObject({ x: 20, y: 30, width: 400, height: 300 })
  })

  it('docks a floating tab and keeps its last rect', () => {
    let state = open(createInitialWorkbenchState(), input(), 'floating')
    const rect = state.tabs[0].floatingRect

    state = dispatch(state, { type: 'dock', id: state.tabs[0].id })

    expect(state.tabs[0].mode).toBe('docked')
    expect(state.tabs[0].floatingRect).toBeUndefined()
    expect(state.tabs[0].lastFloatingRect).toEqual(rect)
    expect(state.activeDockedTabId).toBe(state.tabs[0].id)
    expect(state.dockExpanded).toBe(true)
  })

  it('minimizes into the dock without expanding it', () => {
    let state = createInitialWorkbenchState()
    state = open(state, input({ sessionId: 'ses-a' }), 'docked')
    state = open(state, input({ sessionId: 'ses-b' }), 'floating')
    const rect = tabBySession(state, 'ses-b').floatingRect

    state = dispatch(state, { type: 'minimize', id: tabBySession(state, 'ses-b').id })

    expect(tabBySession(state, 'ses-b').mode).toBe('docked')
    expect(tabBySession(state, 'ses-b').floatingRect).toBeUndefined()
    expect(tabBySession(state, 'ses-b').lastFloatingRect).toEqual(rect)
    expect(state.activeDockedTabId).toBe(tabBySession(state, 'ses-b').id)
    expect(state.dockExpanded).toBe(true)
  })

  it('docks every floating tab and activates the previously frontmost one', () => {
    let state = createInitialWorkbenchState()
    state = open(state, input({ sessionId: 'ses-a' }), 'floating')
    state = open(state, input({ sessionId: 'ses-b' }), 'floating')
    state = open(state, input({ sessionId: 'ses-c' }), 'floating')

    state = dispatch(state, { type: 'dockAll' })

    expect(state.tabs.every((tab) => tab.mode === 'docked')).toBe(true)
    expect(state.floatingOrder).toEqual([])
    expect(state.activeDockedTabId).toBe(tabBySession(state, 'ses-c').id)
    expect(state.dockExpanded).toBe(true)
  })

  it('auto-collapses the dock when nothing is docked', () => {
    let state = open(createInitialWorkbenchState(), input(), 'docked')
    state = dispatch(state, { type: 'toggleDockMaximized' })
    state = dispatch(state, { type: 'float', id: state.tabs[0].id, viewport })

    expect(state.dockExpanded).toBe(false)
    expect(state.dockMaximized).toBe(false)
  })
})

describe('raise', () => {
  it('moves a tab to the front of the stack', () => {
    let state = createInitialWorkbenchState()
    state = open(state, input({ sessionId: 'ses-a' }), 'floating')
    state = open(state, input({ sessionId: 'ses-b' }), 'floating')

    state = dispatch(state, { type: 'raise', id: tabBySession(state, 'ses-a').id })

    expect(state.floatingOrder).toEqual([
      tabBySession(state, 'ses-b').id,
      tabBySession(state, 'ses-a').id,
    ])
  })

  it('returns the same state when the tab is already frontmost', () => {
    let state = createInitialWorkbenchState()
    state = open(state, input({ sessionId: 'ses-a' }), 'floating')

    const next = dispatch(state, { type: 'raise', id: tabBySession(state, 'ses-a').id })

    expect(next).toBe(state)
  })
})

describe('floating rect and layout actions', () => {
  it('clamps a rect set directly', () => {
    let state = open(createInitialWorkbenchState(), input(), 'floating')

    state = dispatch(state, {
      type: 'setFloatingRect',
      id: state.tabs[0].id,
      rect: { x: -999, y: -999, width: 10, height: 10 },
      viewport,
    })

    expect(state.tabs[0].floatingRect).toEqual({
      x: 96 - WORKBENCH_MIN_WIDTH,
      y: 0,
      width: WORKBENCH_MIN_WIDTH,
      height: 240,
    })
  })

  it('toggles maximization', () => {
    let state = open(createInitialWorkbenchState(), input(), 'docked')
    state = dispatch(state, { type: 'toggleMaximize', id: state.tabs[0].id })
    expect(state.tabs[0].maximized).toBe(true)
    state = dispatch(state, { type: 'toggleMaximize', id: state.tabs[0].id })
    expect(state.tabs[0].maximized).toBe(false)
  })

  it('sets the pane layout', () => {
    let state = open(
      createInitialWorkbenchState(),
      input({ terminalTarget: { kind: 'repo', repoId: 1 } }),
      'docked',
    )
    state = dispatch(state, { type: 'setPaneLayout', id: state.tabs[0].id, layout: 'chat' })

    expect(state.tabs[0].paneLayout).toBe('chat')
  })

  it('selects a docked tab', () => {
    let state = createInitialWorkbenchState()
    state = open(state, input({ sessionId: 'ses-a' }), 'docked')
    state = open(state, input({ sessionId: 'ses-b' }), 'docked')

    state = dispatch(state, { type: 'selectDocked', id: tabBySession(state, 'ses-a').id })

    expect(state.activeDockedTabId).toBe(tabBySession(state, 'ses-a').id)
  })

  it('resets dock maximization when collapsing', () => {
    let state = open(createInitialWorkbenchState(), input(), 'docked')
    state = dispatch(state, { type: 'toggleDockMaximized' })
    state = dispatch(state, { type: 'setDockExpanded', expanded: false })

    expect(state.dockExpanded).toBe(false)
    expect(state.dockMaximized).toBe(false)
  })

  it('toggles dock maximization', () => {
    let state = open(createInitialWorkbenchState(), input(), 'docked')
    state = dispatch(state, { type: 'toggleDockMaximized' })

    expect(state.dockMaximized).toBe(true)
  })

  it('clamps the dock height', () => {
    let state = createInitialWorkbenchState()

    state = dispatch(state, { type: 'setDockHeight', height: 9999, viewportHeight: 800 })
    expect(state.dockHeight).toBe(640)

    state = dispatch(state, { type: 'setDockHeight', height: 10, viewportHeight: 800 })
    expect(state.dockHeight).toBe(WORKBENCH_DOCK_MIN_HEIGHT)
  })
})

describe('updateTab', () => {
  it('patches present fields', () => {
    let state = open(createInitialWorkbenchState(), input(), 'docked')
    state = dispatch(state, {
      type: 'updateTab',
      id: state.tabs[0].id,
      patch: { title: 'Renamed', terminalId: 'pty-1' },
    })

    expect(state.tabs[0].title).toBe('Renamed')
    expect(state.tabs[0].terminalId).toBe('pty-1')
  })

  it('clears a field present with undefined', () => {
    let state = open(
      createInitialWorkbenchState(),
      input({ terminalTarget: { kind: 'repo', repoId: 1 } }),
      'docked',
    )
    state = dispatch(state, {
      type: 'updateTab',
      id: state.tabs[0].id,
      patch: { sessionId: undefined },
    })

    expect(state.tabs[0].sessionId).toBeUndefined()
    expect(workbenchTabKind(state.tabs[0])).toBe('terminal')
  })

  it('removes a tab left without a session and terminal target', () => {
    let state = open(
      createInitialWorkbenchState(),
      input({ terminalTarget: { kind: 'repo', repoId: 1 } }),
      'docked',
    )
    state = dispatch(state, {
      type: 'updateTab',
      id: state.tabs[0].id,
      patch: { sessionId: undefined, terminalTarget: undefined },
    })

    expect(state.tabs).toEqual([])
    expect(state.activeDockedTabId).toBeNull()
  })
})

describe('clampToViewport', () => {
  it('pulls floating rects and the dock height into a smaller viewport', () => {
    let state = open(createInitialWorkbenchState(), input(), 'floating')
    state = dispatch(state, { type: 'setDockHeight', height: 600, viewportHeight: 800 })

    state = dispatch(state, { type: 'clampToViewport', viewport: { width: 500, height: 400 } })

    expect(state.tabs[0].floatingRect).toMatchObject({ width: 500, height: 400 })
    expect(state.tabs[0].floatingRect?.x).toBeGreaterThanOrEqual(96 - 500)
    expect(state.dockHeight).toBe(400 - 160)
  })
})

describe('hydrate', () => {
  it('normalizes an inconsistent restored state', () => {
    const restored = open(createInitialWorkbenchState(), input(), 'docked')
    const hydrated = dispatch(createInitialWorkbenchState(), {
      type: 'hydrate',
      state: {
        ...restored,
        floatingOrder: [],
        dockExpanded: true,
        dockMaximized: true,
        tabs: restored.tabs.map((tab): WorkbenchTab => ({ ...tab, mode: 'floating' })),
        activeDockedTabId: restored.tabs[0].id,
      },
    })

    expect(hydrated.dockExpanded).toBe(false)
    expect(hydrated.dockMaximized).toBe(false)
    expect(hydrated.activeDockedTabId).toBeNull()
    expect(hydrated.floatingOrder).toEqual([restored.tabs[0].id])
  })

  it('replaces an invalid active docked id with the first docked tab', () => {
    let state = createInitialWorkbenchState()
    state = open(state, input({ sessionId: 'ses-a' }), 'docked')
    state = open(state, input({ sessionId: 'ses-b' }), 'docked')

    const hydrated = dispatch(createInitialWorkbenchState(), {
      type: 'hydrate',
      state: { ...state, activeDockedTabId: 'wb-999' },
    })

    expect(hydrated.activeDockedTabId).toBe(tabBySession(state, 'ses-a').id)
  })
})
