import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useMobileDrawer } from './useMobileDrawer'
import { createRouterWrapper, renderHookWithRouter } from '@/test/test-utils'

describe('useMobileDrawer', () => {
  it('reports no overlay without a mobileTab param', () => {
    const { result } = renderHookWithRouter(() => useMobileDrawer())

    expect(result.current.overlay).toBeNull()
    expect(result.current.isDrawerOpen).toBe(false)
  })

  it.each(['drawer', 'catchup'] as const)('resolves a %s overlay from the url', (key) => {
    const { result } = renderHook(() => useMobileDrawer(), {
      wrapper: createRouterWrapper([`/?mobileTab=${key}`]),
    })

    expect(result.current.overlay).toBe(key)
    expect(result.current.isDrawerOpen).toBe(key === 'drawer')
  })

  it('resolves unknown values to null', () => {
    const { result } = renderHook(() => useMobileDrawer(), {
      wrapper: createRouterWrapper(['/?mobileTab=sessions']),
    })

    expect(result.current.overlay).toBeNull()
  })

  it('openDrawer pushes the drawer param', () => {
    const { result } = renderHookWithRouter(() => useMobileDrawer())

    act(() => {
      result.current.openDrawer()
    })

    expect(result.current.overlay).toBe('drawer')
    expect(result.current.isDrawerOpen).toBe(true)
  })

  it('openCatchUp pushes the catchup param', () => {
    const { result } = renderHookWithRouter(() => useMobileDrawer())

    act(() => {
      result.current.openCatchUp()
    })

    expect(result.current.overlay).toBe('catchup')
  })

  it('close removes the mobileTab param', () => {
    const { result } = renderHook(() => useMobileDrawer(), {
      wrapper: createRouterWrapper(['/?mobileTab=drawer']),
    })

    act(() => {
      result.current.close()
    })

    expect(result.current.overlay).toBeNull()
  })
})
