import { useCallback, useEffect, useRef } from 'react'
import { create } from 'zustand'

export type SpeechSurfaceMode = 'session-messages' | 'overlay'

export interface RegisteredSpeechSurface {
  id: string
  getElement: () => HTMLElement | null
  getScrollContainer?: () => HTMLElement | null
  mode: SpeechSurfaceMode
  priority: number
  modal: boolean
  bottomInset?: number
  order: number
}

interface SpeechSurfaceStore {
  inSessionCount: number
  surfaces: RegisteredSpeechSurface[]
  enterSession: () => () => void
  registerSurface: (surface: Omit<RegisteredSpeechSurface, 'order'>) => void
  unregisterSurface: (id: string) => void
  reset: () => void
}

function nextOrder(surfaces: readonly RegisteredSpeechSurface[]): number {
  return surfaces.reduce((max, surface) => Math.max(max, surface.order), -1) + 1
}

export const useSpeechSurfaceStore = create<SpeechSurfaceStore>((set) => ({
  inSessionCount: 0,
  surfaces: [],
  enterSession: () => {
    set((state) => ({ inSessionCount: state.inSessionCount + 1 }))
    let released = false
    return () => {
      if (released) return
      released = true
      set((state) => ({ inSessionCount: Math.max(0, state.inSessionCount - 1) }))
    }
  },
  registerSurface: (surface) =>
    set((state) => {
      const existing = state.surfaces.find((item) => item.id === surface.id)
      if (existing) {
        return {
          surfaces: state.surfaces.map((item) =>
            item.id === surface.id ? { ...surface, order: item.order } : item,
          ),
        }
      }
      return {
        surfaces: [...state.surfaces, { ...surface, order: nextOrder(state.surfaces) }],
      }
    }),
  unregisterSurface: (id) =>
    set((state) => ({ surfaces: state.surfaces.filter((item) => item.id !== id) })),
  reset: () => set({ inSessionCount: 0, surfaces: [] }),
}))

export function getTopSurface(surfaces: readonly RegisteredSpeechSurface[]): RegisteredSpeechSurface | null {
  let top: RegisteredSpeechSurface | null = null
  for (const surface of surfaces) {
    if (
      top === null ||
      surface.priority > top.priority ||
      (surface.priority === top.priority && surface.order > top.order)
    ) {
      top = surface
    }
  }
  return top
}

export function getTopModalSurface(surfaces: readonly RegisteredSpeechSurface[]): RegisteredSpeechSurface | null {
  return getTopSurface(surfaces.filter((surface) => surface.modal))
}

export function hasModalSurface(surfaces: readonly RegisteredSpeechSurface[]): boolean {
  return surfaces.some((surface) => surface.modal)
}

export function isSurfaceControlVisible(surfaces: readonly RegisteredSpeechSurface[], id: string): boolean {
  const topModal = getTopModalSurface(surfaces)
  if (topModal !== null) return topModal.id === id
  return surfaces.some((surface) => surface.id === id)
}

export function useSessionSpeechScope(active = true): void {
  useEffect(() => {
    if (!active) return
    return useSpeechSurfaceStore.getState().enterSession()
  }, [active])
}

export function useSpeechSurface(
  config: Omit<RegisteredSpeechSurface, 'order'> & { enabled: boolean },
): void {
  const configRef = useRef(config)
  configRef.current = config
  const { enabled, id, mode, priority, modal, bottomInset } = config
  const getElement = useCallback(() => configRef.current.getElement(), [])
  const getScrollContainer = useCallback(
    () => configRef.current.getScrollContainer?.() ?? null,
    [],
  )

  useEffect(() => {
    if (!enabled) {
      useSpeechSurfaceStore.getState().unregisterSurface(id)
      return
    }
    useSpeechSurfaceStore.getState().registerSurface({
      id,
      getElement,
      getScrollContainer,
      mode,
      priority,
      modal,
      bottomInset,
    })
  }, [enabled, id, mode, priority, modal, bottomInset, getElement, getScrollContainer])

  useEffect(
    () => () => {
      useSpeechSurfaceStore.getState().unregisterSurface(id)
    },
    [id],
  )
}
