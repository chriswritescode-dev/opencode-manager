import { describe, expect, it } from 'vitest'
import type { JsonObject } from '@opencode-manager/shared/utils'
import { readStoredValue, writeStoredValue } from '@/lib/persistentStorage'
import {
  WORKBENCH_DOCK_DEFAULT_HEIGHT,
  WORKBENCH_DOCK_MIN_HEIGHT,
} from './workbenchGeometry'
import {
  createInitialWorkbenchState,
  workbenchReducer,
  type WorkbenchState,
} from './workbenchReducer'
import {
  WORKBENCH_DOCK_HEIGHT_STORAGE_KEY,
  WORKBENCH_STATE_STORAGE_KEY,
  readWorkbenchState,
  writeWorkbenchDockHeight,
  writeWorkbenchState,
} from './workbenchStorage'

const viewport = { width: 1200, height: 800 }

function tab(id: string): JsonObject {
  return {
    id,
    title: 'Chat',
    projectLabel: 'Project',
    serverId: 'local',
    directory: '/tmp/project',
    sessionId: 'ses-1',
    paneLayout: 'chat',
    mode: 'docked',
    maximized: false,
  }
}

function writePersisted(payload: JsonObject): void {
  writeStoredValue(WORKBENCH_STATE_STORAGE_KEY, payload)
}

describe('readWorkbenchState', () => {
  it('round-trips a written state', () => {
    let state: WorkbenchState = createInitialWorkbenchState()
    state = workbenchReducer(state, {
      type: 'open',
      input: {
        title: 'Chat',
        projectLabel: 'Project',
        serverId: 'local',
        directory: '/tmp/project',
        sessionId: 'ses-1',
      },
      placement: 'docked',
      viewport,
    })
    state = workbenchReducer(state, {
      type: 'open',
      input: {
        title: 'Terminal',
        projectLabel: 'Project',
        serverId: 'local',
        directory: '/tmp/project',
        sessionId: 'ses-2',
        terminalTarget: { kind: 'repo', repoId: 4 },
      },
      placement: 'floating',
      viewport,
    })
    writeWorkbenchState(state)
    writeWorkbenchDockHeight(220)

    const restored = readWorkbenchState(viewport)

    expect(restored.tabs).toEqual(state.tabs)
    expect(restored.activeDockedTabId).toBe(state.activeDockedTabId)
    expect(restored.floatingOrder).toEqual(state.floatingOrder)
    expect(restored.dockExpanded).toBe(true)
    expect(restored.nextTabSeq).toBe(3)
    expect(restored.dockHeight).toBe(220)
  })

  it('returns the initial state when the key is missing', () => {
    expect(readWorkbenchState(viewport)).toEqual(createInitialWorkbenchState())
  })

  it('returns the initial state on invalid JSON', () => {
    localStorage.setItem(WORKBENCH_STATE_STORAGE_KEY, '{not json')

    expect(readWorkbenchState(viewport)).toEqual(createInitialWorkbenchState())
  })

  it('returns the initial state when the schema fails', () => {
    writeStoredValue(WORKBENCH_STATE_STORAGE_KEY, { version: 2, tabs: [] })

    expect(readWorkbenchState(viewport)).toEqual(createInitialWorkbenchState())
  })

  it('drops duplicate ids and tabs with neither a session nor a terminal target', () => {
    const duplicate: JsonObject = { ...tab('wb-1'), title: 'Duplicate' }
    const bare: JsonObject = { ...tab('wb-2') }
    delete bare.sessionId

    writePersisted({
      version: 1,
      tabs: [tab('wb-1'), duplicate, bare],
      activeDockedTabId: 'wb-1',
      floatingOrder: [],
      dockExpanded: true,
      dockMaximized: false,
    })

    const restored = readWorkbenchState(viewport)

    expect(restored.tabs).toHaveLength(1)
    expect(restored.tabs[0].title).toBe('Chat')
  })

  it('clamps restored rects to a smaller viewport', () => {
    const moving: JsonObject = {
      ...tab('wb-1'),
      mode: 'floating',
      floatingRect: { x: 64, y: 48, width: 720, height: 480 },
    }

    writePersisted({
      version: 1,
      tabs: [moving],
      activeDockedTabId: null,
      floatingOrder: ['wb-1'],
      dockExpanded: false,
      dockMaximized: false,
    })

    const restored = readWorkbenchState({ width: 500, height: 400 })

    expect(restored.tabs[0].floatingRect).toMatchObject({ width: 500, height: 400 })
  })

  it('seeds nextTabSeq above the largest restored id', () => {
    writePersisted({
      version: 1,
      tabs: [tab('wb-3'), tab('wb-7')],
      activeDockedTabId: 'wb-3',
      floatingOrder: [],
      dockExpanded: true,
      dockMaximized: false,
    })

    expect(readWorkbenchState(viewport).nextTabSeq).toBe(8)
  })

  it('clamps the stored dock height', () => {
    writeWorkbenchDockHeight(9999)
    expect(readWorkbenchState(viewport).dockHeight).toBe(viewport.height - 160)

    writeWorkbenchDockHeight(10)
    expect(readWorkbenchState(viewport).dockHeight).toBe(WORKBENCH_DOCK_MIN_HEIGHT)
  })

  it('defaults the dock height when nothing is stored', () => {
    expect(readWorkbenchState(viewport).dockHeight).toBe(WORKBENCH_DOCK_DEFAULT_HEIGHT)
  })
})

describe('writeWorkbenchState', () => {
  it('writes a versioned shape', () => {
    const state = workbenchReducer(createInitialWorkbenchState(), {
      type: 'open',
      input: {
        title: 'Chat',
        projectLabel: 'Project',
        serverId: 'local',
        directory: '/tmp/project',
        sessionId: 'ses-1',
      },
      placement: 'docked',
      viewport,
    })

    writeWorkbenchState(state)

    const stored = readStoredValue(WORKBENCH_STATE_STORAGE_KEY)
    expect(stored).not.toBeNull()
    expect(JSON.parse(stored ?? 'null')).toMatchObject({ version: 1 })
  })

  it('removes the key when there are no tabs', () => {
    writeWorkbenchState(createInitialWorkbenchState())

    expect(readStoredValue(WORKBENCH_STATE_STORAGE_KEY)).toBeNull()
  })
})

describe('writeWorkbenchDockHeight', () => {
  it('stores the height as a number', () => {
    writeWorkbenchDockHeight(240)

    expect(readStoredValue(WORKBENCH_DOCK_HEIGHT_STORAGE_KEY)).toBe('240')
  })
})
