import { create } from 'zustand'

interface UIStateStore {
  editingMessageSessionId: string | null
  setEditingMessageSessionId: (sessionId: string | null) => void
  isToolRailMounted: boolean
  setToolRailMounted: (mounted: boolean) => void
}

export const useUIState = create<UIStateStore>((set) => ({
  editingMessageSessionId: null,
  setEditingMessageSessionId: (sessionId: string | null) => set({ editingMessageSessionId: sessionId }),
  isToolRailMounted: false,
  setToolRailMounted: (mounted: boolean) => set({ isToolRailMounted: mounted }),
}))

export function clearEditingMessageSession(sessionId: string): void {
  const state = useUIState.getState()
  if (state.editingMessageSessionId === sessionId) state.setEditingMessageSessionId(null)
}
