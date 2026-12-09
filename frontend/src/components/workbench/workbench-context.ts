import { createContext, useContext } from 'react'
import {
  WORKBENCH_TASKBAR_HEIGHT,
  type WindowRect,
  type WorkbenchViewport,
} from '@/lib/workbench/workbenchGeometry'
import type {
  WorkbenchPaneLayout,
  WorkbenchState,
  WorkbenchTabInput,
  WorkbenchTabMode,
  WorkbenchTabPatch,
} from '@/lib/workbench/workbenchReducer'

function taskbarHeight(): number {
  const fontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  return Number.isFinite(fontSize) && fontSize > 0 ? fontSize * 2 : WORKBENCH_TASKBAR_HEIGHT
}

export function readWorkbenchViewport(): WorkbenchViewport {
  return {
    width: window.innerWidth,
    height: window.innerHeight - taskbarHeight(),
  }
}

export interface WorkbenchContextValue {
  state: WorkbenchState
  viewport: WorkbenchViewport
  openSession: (input: WorkbenchTabInput, placement?: WorkbenchTabMode) => void
  openTerminal: (input: WorkbenchTabInput, placement?: WorkbenchTabMode) => void
  close: (id: string) => void
  activate: (id: string) => void
  float: (id: string, rect?: WindowRect) => void
  dock: (id: string) => void
  minimize: (id: string) => void
  dockAll: () => void
  raise: (id: string) => void
  setFloatingRect: (id: string, rect: WindowRect) => void
  toggleMaximize: (id: string) => void
  setPaneLayout: (id: string, layout: WorkbenchPaneLayout) => void
  selectDocked: (id: string) => void
  setDockExpanded: (expanded: boolean) => void
  toggleDockMaximized: () => void
  setDockHeight: (height: number) => void
  updateTab: (id: string, patch: WorkbenchTabPatch) => void
}

export const WorkbenchContext = createContext<WorkbenchContextValue | null>(null)

export function useWorkbench(): WorkbenchContextValue | null {
  return useContext(WorkbenchContext)
}
