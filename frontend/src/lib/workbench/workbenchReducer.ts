import { terminalTargetKey, type TerminalTarget } from '@/lib/terminal-target'
import {
  WORKBENCH_DOCK_DEFAULT_HEIGHT,
  cascadeFloatingRect,
  clampDockHeight,
  clampFloatingRect,
  type WindowRect,
  type WorkbenchViewport,
} from './workbenchGeometry'

export type WorkbenchPaneLayout = 'split' | 'chat' | 'terminal'

export type WorkbenchTabMode = 'docked' | 'floating'

export type WorkbenchTab = {
  id: string
  title: string
  projectLabel: string
  repoId?: number
  serverId: string
  directory: string
  sessionId?: string
  terminalTarget?: TerminalTarget
  terminalId?: string
  paneLayout: WorkbenchPaneLayout
  mode: WorkbenchTabMode
  floatingRect?: WindowRect
  lastFloatingRect?: WindowRect
  maximized: boolean
}

export type WorkbenchTabInput = {
  title: string
  projectLabel: string
  repoId?: number
  serverId: string
  directory: string
  sessionId?: string
  terminalTarget?: TerminalTarget
  terminalId?: string
}

export type WorkbenchState = {
  tabs: WorkbenchTab[]
  activeDockedTabId: string | null
  floatingOrder: string[]
  dockExpanded: boolean
  dockMaximized: boolean
  dockHeight: number
  nextTabSeq: number
}

export type WorkbenchTabPatch = {
  title?: string
  sessionId?: string
  terminalId?: string
  terminalTarget?: TerminalTarget
}

export type WorkbenchAction =
  | { type: 'open'; input: WorkbenchTabInput; placement: WorkbenchTabMode; viewport: WorkbenchViewport }
  | { type: 'close'; id: string }
  | { type: 'activate'; id: string; viewport: WorkbenchViewport }
  | { type: 'float'; id: string; viewport: WorkbenchViewport; rect?: WindowRect }
  | { type: 'dock'; id: string }
  | { type: 'minimize'; id: string }
  | { type: 'dockAll' }
  | { type: 'raise'; id: string }
  | { type: 'setFloatingRect'; id: string; rect: WindowRect; viewport: WorkbenchViewport }
  | { type: 'toggleMaximize'; id: string }
  | { type: 'setPaneLayout'; id: string; layout: WorkbenchPaneLayout }
  | { type: 'selectDocked'; id: string }
  | { type: 'setDockExpanded'; expanded: boolean }
  | { type: 'toggleDockMaximized' }
  | { type: 'setDockHeight'; height: number; viewportHeight: number }
  | { type: 'updateTab'; id: string; patch: WorkbenchTabPatch }
  | { type: 'clampToViewport'; viewport: WorkbenchViewport }
  | { type: 'hydrate'; state: WorkbenchState }

export function createInitialWorkbenchState(
  dockHeight: number = WORKBENCH_DOCK_DEFAULT_HEIGHT,
): WorkbenchState {
  return {
    tabs: [],
    activeDockedTabId: null,
    floatingOrder: [],
    dockExpanded: false,
    dockMaximized: false,
    dockHeight,
    nextTabSeq: 1,
  }
}

export function workbenchTabKind(tab: WorkbenchTab): 'chat' | 'terminal' | 'paired' {
  if (tab.sessionId !== undefined && tab.terminalTarget !== undefined) return 'paired'
  if (tab.sessionId !== undefined) return 'chat'
  return 'terminal'
}

export function resolvePaneLayout(tab: WorkbenchTab): WorkbenchPaneLayout {
  const kind = workbenchTabKind(tab)
  return kind === 'paired' ? tab.paneLayout : kind
}

export function frontmostFloatingId(state: WorkbenchState): string | null {
  return state.floatingOrder.length > 0
    ? state.floatingOrder[state.floatingOrder.length - 1]
    : null
}

export function floatingStackIndex(state: WorkbenchState, id: string): number {
  return state.floatingOrder.indexOf(id)
}

export function findMatchingTab(
  state: WorkbenchState,
  input: WorkbenchTabInput,
): WorkbenchTab | null {
  if (input.sessionId !== undefined) {
    return (
      state.tabs.find(
        (tab) => tab.serverId === input.serverId && tab.sessionId === input.sessionId,
      ) ?? null
    )
  }
  if (input.terminalTarget === undefined) return null
  const targetKey = terminalTargetKey(input.terminalTarget)
  return (
    state.tabs.find(
      (tab) =>
        tab.sessionId === undefined &&
        tab.terminalTarget !== undefined &&
        tab.directory === input.directory &&
        terminalTargetKey(tab.terminalTarget) === targetKey,
    ) ?? null
  )
}

function applyInputToMatch(tab: WorkbenchTab, input: WorkbenchTabInput): WorkbenchTab {
  const upgradesToPaired = input.terminalTarget !== undefined && tab.terminalTarget === undefined
  const terminalId = input.terminalId ?? tab.terminalId
  if (!upgradesToPaired && terminalId === tab.terminalId && input.title === tab.title) {
    return tab
  }

  const updated: WorkbenchTab = { ...tab, title: input.title }
  if (terminalId !== undefined) updated.terminalId = terminalId
  if (upgradesToPaired && input.terminalTarget !== undefined) {
    updated.terminalTarget = input.terminalTarget
    updated.paneLayout = 'split'
  }
  return updated
}

function toDocked(tab: WorkbenchTab): WorkbenchTab {
  return {
    ...tab,
    mode: 'docked',
    floatingRect: undefined,
    lastFloatingRect: tab.floatingRect ?? tab.lastFloatingRect,
    maximized: false,
  }
}

function floatingRectsExcept(state: WorkbenchState, id: string): WindowRect[] {
  const rects: WindowRect[] = []
  for (const tab of state.tabs) {
    if (tab.id !== id && tab.mode === 'floating' && tab.floatingRect !== undefined) {
      rects.push(tab.floatingRect)
    }
  }
  return rects
}

function normalizeWorkbenchState(state: WorkbenchState): WorkbenchState {
  if (state.tabs.length === 0) {
    if (
      state.activeDockedTabId === null &&
      state.floatingOrder.length === 0 &&
      !state.dockExpanded &&
      !state.dockMaximized
    ) {
      return state
    }
    return {
      ...state,
      activeDockedTabId: null,
      floatingOrder: [],
      dockExpanded: false,
      dockMaximized: false,
    }
  }

  const floatingTabs: WorkbenchTab[] = []
  const dockedTabs: WorkbenchTab[] = []
  for (const tab of state.tabs) {
    if (tab.mode === 'floating') floatingTabs.push(tab)
    else dockedTabs.push(tab)
  }

  const floatingIds = new Set(floatingTabs.map((tab) => tab.id))
  const orderedIds = new Set<string>()
  const floatingOrder: string[] = []
  for (const id of state.floatingOrder) {
    if (floatingIds.has(id) && !orderedIds.has(id)) {
      floatingOrder.push(id)
      orderedIds.add(id)
    }
  }
  for (const tab of floatingTabs) {
    if (!orderedIds.has(tab.id)) {
      floatingOrder.push(tab.id)
      orderedIds.add(tab.id)
    }
  }

  const allFloating = dockedTabs.length === 0
  const dockExpanded = allFloating ? false : state.dockExpanded
  const dockMaximized = dockExpanded ? state.dockMaximized : false
  const activeDockedTabId =
    state.activeDockedTabId !== null &&
    dockedTabs.some((tab) => tab.id === state.activeDockedTabId)
      ? state.activeDockedTabId
      : dockedTabs[0]?.id ?? null

  return {
    ...state,
    activeDockedTabId,
    floatingOrder,
    dockExpanded,
    dockMaximized,
  }
}

function raiseTab(state: WorkbenchState, id: string): WorkbenchState {
  const index = state.floatingOrder.indexOf(id)
  if (index === -1 || index === state.floatingOrder.length - 1) return state
  return normalizeWorkbenchState({
    ...state,
    floatingOrder: [...state.floatingOrder.filter((candidate) => candidate !== id), id],
  })
}

function floatTab(
  state: WorkbenchState,
  id: string,
  viewport: WorkbenchViewport,
  rect?: WindowRect,
): WorkbenchState {
  const tab = state.tabs.find((candidate) => candidate.id === id)
  if (tab === undefined) return state

  const floatingRect =
    rect !== undefined
      ? clampFloatingRect(rect, viewport)
      : tab.lastFloatingRect !== undefined
        ? clampFloatingRect(tab.lastFloatingRect, viewport)
        : cascadeFloatingRect(floatingRectsExcept(state, id), viewport)

  const tabs = state.tabs.map((candidate): WorkbenchTab => {
    if (candidate.id !== id) return candidate
    return { ...candidate, mode: 'floating', floatingRect }
  })

  return normalizeWorkbenchState({
    ...state,
    tabs,
    activeDockedTabId: state.activeDockedTabId === id ? null : state.activeDockedTabId,
    floatingOrder: [...state.floatingOrder.filter((candidate) => candidate !== id), id],
  })
}

function dockTab(state: WorkbenchState, id: string, keepExpanded: boolean): WorkbenchState {
  const tab = state.tabs.find((candidate) => candidate.id === id)
  if (tab === undefined) return state

  return normalizeWorkbenchState({
    ...state,
    tabs: state.tabs.map((candidate) => (candidate.id === id ? toDocked(candidate) : candidate)),
    activeDockedTabId: id,
    dockExpanded: keepExpanded ? state.dockExpanded : true,
    floatingOrder: state.floatingOrder.filter((candidate) => candidate !== id),
  })
}

function removeTab(state: WorkbenchState, id: string): WorkbenchState {
  return normalizeWorkbenchState({
    ...state,
    tabs: state.tabs.filter((tab) => tab.id !== id),
    activeDockedTabId: state.activeDockedTabId === id ? null : state.activeDockedTabId,
  })
}

export function workbenchReducer(state: WorkbenchState, action: WorkbenchAction): WorkbenchState {
  switch (action.type) {
    case 'open': {
      const input = action.input
      const match = findMatchingTab(state, input)

      if (match !== null) {
        const updated = applyInputToMatch(match, input)
        const nextState =
          updated === match
            ? state
            : { ...state, tabs: state.tabs.map((tab) => (tab.id === match.id ? updated : tab)) }
        if (updated.mode === 'floating') {
          return raiseTab(nextState, updated.id)
        }
        if (action.placement === 'floating') {
          return floatTab(nextState, updated.id, action.viewport)
        }
        return normalizeWorkbenchState({
          ...nextState,
          activeDockedTabId: updated.id,
          dockExpanded: true,
        })
      }

      const kind =
        input.sessionId !== undefined && input.terminalTarget !== undefined
          ? 'paired'
          : input.sessionId !== undefined
            ? 'chat'
            : 'terminal'
      const paneLayout: WorkbenchPaneLayout = kind === 'paired' ? 'split' : kind
      const tab: WorkbenchTab = {
        id: `wb-${state.nextTabSeq}`,
        title: input.title,
        projectLabel: input.projectLabel,
        serverId: input.serverId,
        directory: input.directory,
        paneLayout,
        mode: action.placement,
        maximized: false,
      }
      if (input.repoId !== undefined) tab.repoId = input.repoId
      if (input.sessionId !== undefined) tab.sessionId = input.sessionId
      if (input.terminalTarget !== undefined) tab.terminalTarget = input.terminalTarget
      if (input.terminalId !== undefined) tab.terminalId = input.terminalId

      if (action.placement === 'floating') {
        tab.floatingRect = cascadeFloatingRect(floatingRectsExcept(state, tab.id), action.viewport)
      }

      return normalizeWorkbenchState({
        ...state,
        tabs: [...state.tabs, tab],
        nextTabSeq: state.nextTabSeq + 1,
        activeDockedTabId: action.placement === 'docked' ? tab.id : state.activeDockedTabId,
        dockExpanded: action.placement === 'docked' ? true : state.dockExpanded,
        floatingOrder:
          action.placement === 'floating' ? [...state.floatingOrder, tab.id] : state.floatingOrder,
      })
    }

    case 'close':
      return removeTab(state, action.id)

    case 'activate': {
      const tab = state.tabs.find((candidate) => candidate.id === action.id)
      if (tab === undefined) return state

      if (!state.dockExpanded) {
        if (tab.mode === 'docked') {
          const frontmost = frontmostFloatingId(state)
          const floated = floatTab(state, tab.id, action.viewport)
          return frontmost !== null && frontmost !== tab.id
            ? dockTab(floated, frontmost, true)
            : floated
        }
        if (frontmostFloatingId(state) === tab.id) {
          return dockTab(state, tab.id, true)
        }
        return raiseTab(state, tab.id)
      }

      if (tab.mode === 'docked') {
        return normalizeWorkbenchState({
          ...state,
          activeDockedTabId: tab.id,
          dockExpanded: true,
        })
      }
      if (frontmostFloatingId(state) !== tab.id) {
        return raiseTab(state, tab.id)
      }
      return dockTab(state, tab.id, true)
    }

    case 'float':
      return floatTab(state, action.id, action.viewport, action.rect)

    case 'dock':
      return dockTab(state, action.id, false)

    case 'minimize':
      return dockTab(state, action.id, true)

    case 'dockAll': {
      const frontmost = frontmostFloatingId(state)
      const tabs = state.tabs.map((tab): WorkbenchTab =>
        tab.mode === 'floating' ? toDocked(tab) : tab,
      )
      return normalizeWorkbenchState({
        ...state,
        tabs,
        activeDockedTabId: frontmost ?? state.activeDockedTabId,
        floatingOrder: [],
        dockExpanded: true,
      })
    }

    case 'raise':
      return raiseTab(state, action.id)

    case 'setFloatingRect':
      return normalizeWorkbenchState({
        ...state,
        tabs: state.tabs.map((tab): WorkbenchTab =>
          tab.id === action.id
            ? { ...tab, floatingRect: clampFloatingRect(action.rect, action.viewport) }
            : tab,
        ),
      })

    case 'toggleMaximize':
      return normalizeWorkbenchState({
        ...state,
        tabs: state.tabs.map((tab): WorkbenchTab =>
          tab.id === action.id ? { ...tab, maximized: !tab.maximized } : tab,
        ),
      })

    case 'setPaneLayout':
      return normalizeWorkbenchState({
        ...state,
        tabs: state.tabs.map((tab): WorkbenchTab =>
          tab.id === action.id ? { ...tab, paneLayout: action.layout } : tab,
        ),
      })

    case 'selectDocked':
      return normalizeWorkbenchState({ ...state, activeDockedTabId: action.id })

    case 'setDockExpanded':
      return normalizeWorkbenchState({
        ...state,
        dockExpanded: action.expanded,
        dockMaximized: action.expanded ? state.dockMaximized : false,
      })

    case 'toggleDockMaximized':
      return normalizeWorkbenchState({
        ...state,
        dockMaximized: !state.dockMaximized,
      })

    case 'setDockHeight':
      return normalizeWorkbenchState({
        ...state,
        dockHeight: clampDockHeight(action.height, action.viewportHeight),
      })

    case 'updateTab': {
      const tab = state.tabs.find((candidate) => candidate.id === action.id)
      if (tab === undefined) return state

      const updated: WorkbenchTab = { ...tab }
      if (action.patch.title !== undefined) updated.title = action.patch.title
      if ('sessionId' in action.patch) {
        if (action.patch.sessionId === undefined) delete updated.sessionId
        else updated.sessionId = action.patch.sessionId
      }
      if ('terminalId' in action.patch) {
        if (action.patch.terminalId === undefined) delete updated.terminalId
        else updated.terminalId = action.patch.terminalId
      }
      if ('terminalTarget' in action.patch) {
        if (action.patch.terminalTarget === undefined) delete updated.terminalTarget
        else updated.terminalTarget = action.patch.terminalTarget
      }

      if (updated.sessionId === undefined && updated.terminalTarget === undefined) {
        return removeTab(state, action.id)
      }

      return normalizeWorkbenchState({
        ...state,
        tabs: state.tabs.map((candidate) => (candidate.id === action.id ? updated : candidate)),
      })
    }

    case 'clampToViewport':
      return normalizeWorkbenchState({
        ...state,
        tabs: state.tabs.map((tab): WorkbenchTab => {
          const next: WorkbenchTab = { ...tab }
          if (tab.floatingRect !== undefined) {
            next.floatingRect = clampFloatingRect(tab.floatingRect, action.viewport)
          }
          if (tab.lastFloatingRect !== undefined) {
            next.lastFloatingRect = clampFloatingRect(tab.lastFloatingRect, action.viewport)
          }
          return next
        }),
        dockHeight: clampDockHeight(state.dockHeight, action.viewport.height),
      })

    case 'hydrate':
      return normalizeWorkbenchState(action.state)
  }
}
