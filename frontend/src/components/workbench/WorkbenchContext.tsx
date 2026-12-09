import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import {
  type WindowRect,
  type WorkbenchViewport,
} from '@/lib/workbench/workbenchGeometry'
import {
  workbenchReducer,
  type WorkbenchPaneLayout,
  type WorkbenchTabInput,
  type WorkbenchTabMode,
  type WorkbenchTabPatch,
} from '@/lib/workbench/workbenchReducer'
import {
  readWorkbenchState,
  writeWorkbenchDockHeight,
  writeWorkbenchState,
} from '@/lib/workbench/workbenchStorage'
import { WorkbenchContext, readWorkbenchViewport, type WorkbenchContextValue } from './workbench-context'

function readInitialState() {
  return readWorkbenchState(readWorkbenchViewport())
}

export function WorkbenchProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(workbenchReducer, undefined, readInitialState)
  const [viewport, setViewport] = useState<WorkbenchViewport>(readWorkbenchViewport)
  const stateRef = useRef(state)
  stateRef.current = state

  useEffect(() => {
    writeWorkbenchState(stateRef.current)
  }, [state.tabs, state.floatingOrder, state.activeDockedTabId, state.dockExpanded, state.dockMaximized])

  useEffect(() => {
    writeWorkbenchDockHeight(state.dockHeight)
  }, [state.dockHeight])

  useEffect(() => {
    const handleResize = () => {
      const next = readWorkbenchViewport()
      setViewport(next)
      dispatch({ type: 'clampToViewport', viewport: next })
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  const open = useCallback(
    (input: WorkbenchTabInput, placement?: WorkbenchTabMode) => {
      dispatch({
        type: 'open',
        input,
        placement: placement ?? (state.dockExpanded ? 'docked' : 'floating'),
        viewport,
      })
    },
    [state.dockExpanded, viewport],
  )

  const close = useCallback((id: string) => dispatch({ type: 'close', id }), [])
  const activate = useCallback(
    (id: string) => dispatch({ type: 'activate', id, viewport }),
    [viewport],
  )
  const float = useCallback(
    (id: string, rect?: WindowRect) => dispatch({ type: 'float', id, viewport, rect }),
    [viewport],
  )
  const dock = useCallback((id: string) => dispatch({ type: 'dock', id }), [])
  const minimize = useCallback((id: string) => dispatch({ type: 'minimize', id }), [])
  const dockAll = useCallback(() => dispatch({ type: 'dockAll' }), [])
  const raise = useCallback((id: string) => dispatch({ type: 'raise', id }), [])
  const setFloatingRect = useCallback(
    (id: string, rect: WindowRect) => dispatch({ type: 'setFloatingRect', id, rect, viewport }),
    [viewport],
  )
  const toggleMaximize = useCallback((id: string) => dispatch({ type: 'toggleMaximize', id }), [])
  const setPaneLayout = useCallback(
    (id: string, layout: WorkbenchPaneLayout) => dispatch({ type: 'setPaneLayout', id, layout }),
    [],
  )
  const selectDocked = useCallback((id: string) => dispatch({ type: 'selectDocked', id }), [])
  const setDockExpanded = useCallback(
    (expanded: boolean) => dispatch({ type: 'setDockExpanded', expanded }),
    [],
  )
  const toggleDockMaximized = useCallback(() => dispatch({ type: 'toggleDockMaximized' }), [])
  const setDockHeight = useCallback(
    (height: number) => dispatch({ type: 'setDockHeight', height, viewportHeight: viewport.height }),
    [viewport.height],
  )
  const updateTab = useCallback(
    (id: string, patch: WorkbenchTabPatch) => dispatch({ type: 'updateTab', id, patch }),
    [],
  )

  const value = useMemo<WorkbenchContextValue>(
    () => ({
      state,
      viewport,
      openSession: open,
      openTerminal: open,
      close,
      activate,
      float,
      dock,
      minimize,
      dockAll,
      raise,
      setFloatingRect,
      toggleMaximize,
      setPaneLayout,
      selectDocked,
      setDockExpanded,
      toggleDockMaximized,
      setDockHeight,
      updateTab,
    }),
    [
      state,
      viewport,
      open,
      close,
      activate,
      float,
      dock,
      minimize,
      dockAll,
      raise,
      setFloatingRect,
      toggleMaximize,
      setPaneLayout,
      selectDocked,
      setDockExpanded,
      toggleDockMaximized,
      setDockHeight,
      updateTab,
    ],
  )

  return <WorkbenchContext.Provider value={value}>{children}</WorkbenchContext.Provider>
}
