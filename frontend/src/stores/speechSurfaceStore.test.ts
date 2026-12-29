import { beforeEach, describe, expect, it } from 'vitest'
import { renderHook } from '@testing-library/react'
import {
  getTopModalSurface,
  getTopSurface,
  hasModalSurface,
  isSurfaceControlVisible,
  useSessionSpeechScope,
  useSpeechSurface,
  useSpeechSurfaceStore,
  type RegisteredSpeechSurface,
} from './speechSurfaceStore'

function surface(overrides: Partial<RegisteredSpeechSurface> & Pick<RegisteredSpeechSurface, 'id'>): RegisteredSpeechSurface {
  return {
    getElement: () => null,
    mode: 'overlay',
    priority: 0,
    modal: false,
    order: 0,
    ...overrides,
  }
}

describe('speechSurfaceStore', () => {
  beforeEach(() => {
    useSpeechSurfaceStore.getState().reset()
  })

  it('reference counts enterSession and clamps at zero', () => {
    const first = useSpeechSurfaceStore.getState().enterSession()
    const second = useSpeechSurfaceStore.getState().enterSession()
    expect(useSpeechSurfaceStore.getState().inSessionCount).toBe(2)

    first()
    expect(useSpeechSurfaceStore.getState().inSessionCount).toBe(1)

    first()
    expect(useSpeechSurfaceStore.getState().inSessionCount).toBe(1)

    second()
    second()
    expect(useSpeechSurfaceStore.getState().inSessionCount).toBe(0)

    useSpeechSurfaceStore.getState().reset()
    second()
    expect(useSpeechSurfaceStore.getState().inSessionCount).toBe(0)
  })

  it('orders surfaces by priority, then by most recent registration', () => {
    const surfaces = [
      surface({ id: 'main', mode: 'session-messages', priority: 0, order: 0 }),
      surface({ id: 'panel', mode: 'session-messages', priority: 1, order: 1 }),
      surface({ id: 'modal-a', priority: 10, modal: true, order: 2 }),
      surface({ id: 'modal-b', priority: 10, modal: true, order: 3 }),
    ]

    expect(getTopSurface(surfaces)?.id).toBe('modal-b')
    expect(getTopModalSurface(surfaces)?.id).toBe('modal-b')
    expect(hasModalSurface(surfaces)).toBe(true)
    expect(hasModalSurface(surfaces.filter((item) => !item.modal))).toBe(false)
  })

  it('preserves registration order when re-registering an existing surface', () => {
    const store = useSpeechSurfaceStore.getState()
    store.registerSurface({ id: 'modal-a', getElement: () => null, mode: 'overlay', priority: 10, modal: true })
    store.registerSurface({ id: 'modal-b', getElement: () => null, mode: 'overlay', priority: 10, modal: true })

    const firstOrder = useSpeechSurfaceStore.getState().surfaces.find((item) => item.id === 'modal-a')?.order
    store.registerSurface({ id: 'modal-a', getElement: () => null, mode: 'overlay', priority: 10, modal: true })

    const surfaces = useSpeechSurfaceStore.getState().surfaces
    expect(surfaces).toHaveLength(2)
    expect(surfaces.find((item) => item.id === 'modal-a')?.order).toBe(firstOrder)
    expect(getTopSurface(surfaces)?.id).toBe('modal-b')
  })

  it('unregisters surfaces by id', () => {
    const store = useSpeechSurfaceStore.getState()
    store.registerSurface({ id: 'main', getElement: () => null, mode: 'session-messages', priority: 0, modal: false })
    store.registerSurface({ id: 'panel', getElement: () => null, mode: 'overlay', priority: 1, modal: false })
    store.unregisterSurface('main')
    expect(useSpeechSurfaceStore.getState().surfaces.map((item) => item.id)).toEqual(['panel'])
  })

  it('shows all non-modal surfaces when no modal overlay is open', () => {
    const surfaces = [
      surface({ id: 'main', mode: 'session-messages' }),
      surface({ id: 'panel', mode: 'session-messages', priority: 1 }),
    ]
    expect(isSurfaceControlVisible(surfaces, 'main')).toBe(true)
    expect(isSurfaceControlVisible(surfaces, 'panel')).toBe(true)
    expect(isSurfaceControlVisible(surfaces, 'missing')).toBe(false)
  })

  it('shows only the topmost modal overlay and restores lower surfaces when it closes', () => {
    const main = surface({ id: 'main', mode: 'session-messages' })
    const modalA = surface({ id: 'modal-a', priority: 10, modal: true, order: 1 })
    const modalB = surface({ id: 'modal-b', priority: 10, modal: true, order: 2 })

    expect(isSurfaceControlVisible([main, modalA], 'modal-a')).toBe(true)
    expect(isSurfaceControlVisible([main, modalA], 'main')).toBe(false)

    expect(isSurfaceControlVisible([main, modalA, modalB], 'modal-b')).toBe(true)
    expect(isSurfaceControlVisible([main, modalA, modalB], 'modal-a')).toBe(false)
    expect(isSurfaceControlVisible([main, modalA, modalB], 'main')).toBe(false)

    expect(isSurfaceControlVisible([main, modalA], 'modal-a')).toBe(true)
    expect(isSurfaceControlVisible([main], 'main')).toBe(true)
  })
})

describe('speech surface hooks', () => {
  beforeEach(() => {
    useSpeechSurfaceStore.getState().reset()
  })

  it('registers session scope while active', () => {
    const { rerender, unmount } = renderHook(({ active }) => useSessionSpeechScope(active), {
      initialProps: { active: true },
    })
    expect(useSpeechSurfaceStore.getState().inSessionCount).toBe(1)

    rerender({ active: false })
    expect(useSpeechSurfaceStore.getState().inSessionCount).toBe(0)

    rerender({ active: true })
    expect(useSpeechSurfaceStore.getState().inSessionCount).toBe(1)

    unmount()
    expect(useSpeechSurfaceStore.getState().inSessionCount).toBe(0)
  })

  it('registers, updates metadata, and unregisters a speech surface', () => {
    const element = () => document.createElement('div')
    const initial = {
      id: 'overlay-1',
      getElement: element,
      mode: 'overlay' as const,
      priority: 5,
      modal: true,
      bottomInset: 10,
      enabled: true,
    }
    const { rerender, unmount } = renderHook((props) => useSpeechSurface(props), {
      initialProps: initial,
    })

    expect(useSpeechSurfaceStore.getState().surfaces).toHaveLength(1)
    const order = useSpeechSurfaceStore.getState().surfaces[0]?.order
    expect(useSpeechSurfaceStore.getState().surfaces[0]).toMatchObject({
      id: 'overlay-1',
      mode: 'overlay',
      priority: 5,
      modal: true,
      bottomInset: 10,
    })

    rerender({ ...initial, priority: 20, modal: false, bottomInset: 40 })
    expect(useSpeechSurfaceStore.getState().surfaces).toHaveLength(1)
    expect(useSpeechSurfaceStore.getState().surfaces[0]).toMatchObject({
      priority: 20,
      modal: false,
      bottomInset: 40,
      order,
    })

    rerender({ ...initial, enabled: false })
    expect(useSpeechSurfaceStore.getState().surfaces).toHaveLength(0)

    rerender({ ...initial, enabled: true })
    expect(useSpeechSurfaceStore.getState().surfaces).toHaveLength(1)

    unmount()
    expect(useSpeechSurfaceStore.getState().surfaces).toHaveLength(0)
  })

  it('reads the latest callbacks without re-registering', () => {
    const firstElement = document.createElement('div')
    const secondElement = document.createElement('div')
    let currentElement = firstElement
    const { rerender } = renderHook(
      ({ getElement }) =>
        useSpeechSurface({
          id: 'main',
          getElement,
          mode: 'session-messages',
          priority: 0,
          modal: false,
          enabled: true,
        }),
      { initialProps: { getElement: () => currentElement } },
    )

    const before = useSpeechSurfaceStore.getState().surfaces[0]
    expect(before?.getElement()).toBe(firstElement)

    currentElement = secondElement
    rerender({ getElement: () => currentElement })
    const after = useSpeechSurfaceStore.getState().surfaces[0]
    expect(after).toBe(before)
    expect(after?.getElement()).toBe(secondElement)
  })
})
