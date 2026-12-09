import { z } from 'zod'
import { parseJsonText, type JsonObject } from '@opencode-manager/shared/utils'
import {
  readStoredValue,
  removeStoredValue,
  writeStoredValue,
} from '@/lib/persistentStorage'
import {
  WORKBENCH_DOCK_DEFAULT_HEIGHT,
  clampDockHeight,
  clampFloatingRect,
  type WorkbenchViewport,
} from './workbenchGeometry'
import {
  createInitialWorkbenchState,
  workbenchReducer,
  type WorkbenchState,
  type WorkbenchTab,
} from './workbenchReducer'

export const WORKBENCH_STATE_STORAGE_KEY = 'oc:workbench:state'
export const WORKBENCH_DOCK_HEIGHT_STORAGE_KEY = 'oc:workbench:dock-height'

const rectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
})

const terminalTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('repo'), repoId: z.number().int().nonnegative() }),
  z.object({ kind: z.literal('server'), serverId: z.string().min(1) }),
])

const tabSchema = z.object({
  id: z.string().regex(/^wb-\d+$/),
  title: z.string(),
  projectLabel: z.string(),
  repoId: z.number().int().nonnegative().optional(),
  serverId: z.string(),
  directory: z.string(),
  sessionId: z.string().optional(),
  terminalTarget: terminalTargetSchema.optional(),
  terminalId: z.string().optional(),
  paneLayout: z.enum(['split', 'chat', 'terminal']),
  mode: z.enum(['docked', 'floating']),
  floatingRect: rectSchema.optional(),
  lastFloatingRect: rectSchema.optional(),
  maximized: z.boolean(),
})

const persistedStateSchema = z.object({
  version: z.literal(1),
  tabs: z.array(tabSchema),
  activeDockedTabId: z.string().nullable(),
  floatingOrder: z.array(z.string()),
  dockExpanded: z.boolean(),
  dockMaximized: z.boolean(),
})

type PersistedTab = z.infer<typeof tabSchema>

function restoreTab(stored: PersistedTab, viewport: WorkbenchViewport): WorkbenchTab {
  const tab: WorkbenchTab = {
    id: stored.id,
    title: stored.title,
    projectLabel: stored.projectLabel,
    serverId: stored.serverId,
    directory: stored.directory,
    paneLayout: stored.paneLayout,
    mode: stored.mode,
    maximized: stored.maximized,
  }
  if (stored.repoId !== undefined) tab.repoId = stored.repoId
  if (stored.sessionId !== undefined) tab.sessionId = stored.sessionId
  if (stored.terminalTarget !== undefined) tab.terminalTarget = stored.terminalTarget
  if (stored.terminalId !== undefined) tab.terminalId = stored.terminalId
  if (stored.floatingRect !== undefined) {
    tab.floatingRect = clampFloatingRect(stored.floatingRect, viewport)
  }
  if (stored.lastFloatingRect !== undefined) {
    tab.lastFloatingRect = clampFloatingRect(stored.lastFloatingRect, viewport)
  }
  return tab
}

function tabSequence(id: string): number {
  return Number(id.slice('wb-'.length))
}

function readDockHeight(viewportHeight: number): number {
  const stored = readStoredValue(WORKBENCH_DOCK_HEIGHT_STORAGE_KEY)
  if (stored === null) return WORKBENCH_DOCK_DEFAULT_HEIGHT
  const parsed = z.number().safeParse(parseJsonText(stored))
  return parsed.success
    ? clampDockHeight(parsed.data, viewportHeight)
    : WORKBENCH_DOCK_DEFAULT_HEIGHT
}

export function readWorkbenchState(viewport: WorkbenchViewport): WorkbenchState {
  const dockHeight = readDockHeight(viewport.height)
  const stored = readStoredValue(WORKBENCH_STATE_STORAGE_KEY)
  if (stored === null) return createInitialWorkbenchState(dockHeight)

  const parsed = persistedStateSchema.safeParse(parseJsonText(stored))
  if (!parsed.success) return createInitialWorkbenchState(dockHeight)

  const tabs: WorkbenchTab[] = []
  const seenIds = new Set<string>()
  let maxSequence = 0

  for (const storedTab of parsed.data.tabs) {
    if (seenIds.has(storedTab.id)) continue
    if (storedTab.sessionId === undefined && storedTab.terminalTarget === undefined) continue
    seenIds.add(storedTab.id)
    tabs.push(restoreTab(storedTab, viewport))
    maxSequence = Math.max(maxSequence, tabSequence(storedTab.id))
  }

  const state: WorkbenchState = {
    tabs,
    activeDockedTabId: parsed.data.activeDockedTabId,
    floatingOrder: parsed.data.floatingOrder,
    dockExpanded: parsed.data.dockExpanded,
    dockMaximized: parsed.data.dockMaximized,
    dockHeight,
    nextTabSeq: maxSequence + 1,
  }

  return workbenchReducer(state, { type: 'hydrate', state })
}

function tabToJson(tab: WorkbenchTab): JsonObject {
  const json: JsonObject = {
    id: tab.id,
    title: tab.title,
    projectLabel: tab.projectLabel,
    serverId: tab.serverId,
    directory: tab.directory,
    paneLayout: tab.paneLayout,
    mode: tab.mode,
    maximized: tab.maximized,
  }
  if (tab.repoId !== undefined) json.repoId = tab.repoId
  if (tab.sessionId !== undefined) json.sessionId = tab.sessionId
  if (tab.terminalTarget !== undefined) json.terminalTarget = tab.terminalTarget
  if (tab.terminalId !== undefined) json.terminalId = tab.terminalId
  if (tab.floatingRect !== undefined) json.floatingRect = tab.floatingRect
  if (tab.lastFloatingRect !== undefined) json.lastFloatingRect = tab.lastFloatingRect
  return json
}

export function writeWorkbenchState(state: WorkbenchState): void {
  if (state.tabs.length === 0) {
    removeStoredValue(WORKBENCH_STATE_STORAGE_KEY)
    return
  }
  writeStoredValue(WORKBENCH_STATE_STORAGE_KEY, {
    version: 1,
    tabs: state.tabs.map(tabToJson),
    activeDockedTabId: state.activeDockedTabId,
    floatingOrder: state.floatingOrder,
    dockExpanded: state.dockExpanded,
    dockMaximized: state.dockMaximized,
  })
}

export function writeWorkbenchDockHeight(height: number): void {
  writeStoredValue(WORKBENCH_DOCK_HEIGHT_STORAGE_KEY, height)
}
