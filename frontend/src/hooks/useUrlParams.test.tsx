import { useEffect, useRef, useState } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, MemoryRouter, RouterProvider, useLocation, useNavigate } from 'react-router-dom'
import { describe, it, expect } from 'vitest'
import { useUrlParams } from './useUrlParams'
import { renderHookWithRouterAndLocation } from '@/test/test-utils'
import { installNavigationRequest } from '@/test/browserFakes'

describe('useUrlParams', () => {
  it('returns initial search string and searchParams from location', () => {
    const { result } = renderHookWithRouterAndLocation(() => useUrlParams(), ['/?foo=1&bar=2'])
    expect(result.current.search).toBe('?foo=1&bar=2')
    expect(result.current.searchParams.get('foo')).toBe('1')
    expect(result.current.searchParams.get('bar')).toBe('2')
  })

  it('returns empty search when no params', () => {
    const { result } = renderHookWithRouterAndLocation(() => useUrlParams(), ['/'])
    expect(result.current.search).toBe('')
  })

  describe('updateParams', () => {
    it('sets a param and preserves unrelated params', () => {
      const { result, capturedSearch } = renderHookWithRouterAndLocation(() => useUrlParams(), ['/?keep=1'])
      act(() => {
        result.current.updateParams((p) => p.set('dialog', 'mcp'))
      })
      expect(result.current.search).toContain('dialog=mcp')
      expect(result.current.search).toContain('keep=1')
      expect(capturedSearch.current).toContain('dialog=mcp')
      expect(capturedSearch.current).toContain('keep=1')
    })

    it('deletes a param without affecting others', () => {
      const { result, capturedSearch } = renderHookWithRouterAndLocation(() => useUrlParams(), ['/?foo=1&bar=2'])
      act(() => {
        result.current.updateParams((p) => p.delete('foo'))
      })
      expect(result.current.search).not.toContain('foo')
      expect(result.current.search).toContain('bar=2')
      expect(capturedSearch.current).not.toContain('foo')
      expect(capturedSearch.current).toContain('bar=2')
    })

    it('sets and deletes multiple params atomically', () => {
      const { result, capturedSearch } = renderHookWithRouterAndLocation(() => useUrlParams(), ['/?a=1&b=2&c=3'])
      act(() => {
        result.current.updateParams((p) => {
          p.set('x', '10')
          p.delete('a')
          p.set('b', 'updated')
        })
      })
      expect(result.current.search).toContain('x=10')
      expect(result.current.search).toContain('b=updated')
      expect(result.current.search).toContain('c=3')
      expect(result.current.search).not.toContain('a=')
      expect(capturedSearch.current).toContain('x=10')
      expect(capturedSearch.current).toContain('b=updated')
      expect(capturedSearch.current).toContain('c=3')
      expect(capturedSearch.current).not.toContain('a=')
    })

    it('preserves all params when updater makes no changes', () => {
      const { result, capturedSearch } = renderHookWithRouterAndLocation(() => useUrlParams(), ['/?foo=1&bar=2'])
      act(() => {
        result.current.updateParams((_p) => {})
      })
      expect(result.current.search).toContain('foo=1')
      expect(result.current.search).toContain('bar=2')
      expect(capturedSearch.current).toContain('foo=1')
      expect(capturedSearch.current).toContain('bar=2')
    })

    it('handles special characters in param values', () => {
      const { result } = renderHookWithRouterAndLocation(() => useUrlParams())
      act(() => {
        result.current.updateParams((p) => p.set('q', 'hello world & more'))
      })
      expect(result.current.search).toContain('q=hello+world+%26+more')
    })

    it('composes consecutive updates made in the same tick', () => {
      const { result, capturedSearch } = renderHookWithRouterAndLocation(() => useUrlParams(), ['/?keep=1'])
      act(() => {
        result.current.updateParams((p) => {
          p.delete('keep')
          p.set('jobId', '3')
        })
        result.current.updateParams((p) => {
          p.set('jobId', '1')
          p.set('added', 'yes')
        })
      })
      expect(result.current.search).toBe('?jobId=1&added=yes')
      expect(capturedSearch.current).toBe('?jobId=1&added=yes')
    })

    it('keeps a param deleted by an earlier update in the same tick', () => {
      const { result, capturedSearch } = renderHookWithRouterAndLocation(
        () => useUrlParams(),
        ['/?scheduleDialog=delete&jobId=3'],
      )
      act(() => {
        result.current.updateParams((p) => p.delete('scheduleDialog'))
        result.current.updateParams((p) => p.set('jobId', '1'))
      })
      expect(result.current.search).toBe('?jobId=1')
      expect(capturedSearch.current).toBe('?jobId=1')
    })
  })

  describe('closePushedParams', () => {
    it('goes back in history to the entry that pushed the params', () => {
      function Harness() {
        const { search, updateParams, closePushedParams } = useUrlParams()
        const [opened, setOpened] = useState(false)

        useEffect(() => {
          if (opened) updateParams((p) => p.set('sheet', 'open'), 'push')
        }, [opened, updateParams])

        return (
          <div>
            <span data-testid="search">{search}</span>
            <button onClick={() => setOpened(true)}>open</button>
            <button onClick={() => closePushedParams((p) => p.delete('sheet'))}>close</button>
          </div>
        )
      }

      render(
        <MemoryRouter initialEntries={['/repos/2', '/']} initialIndex={1}>
          <Harness />
        </MemoryRouter>,
      )

      act(() => { screen.getByText('open').click() })
      expect(screen.getByTestId('search').textContent).toBe('?sheet=open')

      act(() => { screen.getByText('close').click() })
      expect(screen.getByTestId('search').textContent).toBe('')
    })

    it('replaces instead of going back when the params were not pushed by an opener', () => {
      function Harness() {
        const { search, closePushedParams } = useUrlParams()
        const location = useLocation()

        return (
          <div>
            <span data-testid="search">{search}</span>
            <span data-testid="pathname">{location.pathname}</span>
            <button onClick={() => closePushedParams((p) => p.delete('sheet'))}>close</button>
          </div>
        )
      }

      render(
        <MemoryRouter initialEntries={['/repos/2', '/?sheet=open']} initialIndex={1}>
          <Harness />
        </MemoryRouter>,
      )

      act(() => { screen.getByText('close').click() })
      expect(screen.getByTestId('search').textContent).toBe('')
      expect(screen.getByTestId('pathname').textContent).toBe('/')
    })
  })

  describe('mode: replace (default)', () => {
    it('defaults to replace mode when no mode arg passed', () => {
      const { result, capturedSearch } = renderHookWithRouterAndLocation(() => useUrlParams(), ['/?initial=1'])
      act(() => {
        result.current.updateParams((p) => p.set('added', 'yes'))
      })
      expect(capturedSearch.current).toContain('initial=1')
      expect(capturedSearch.current).toContain('added=yes')
    })

    it('explicit replace does not push a new history entry', () => {
      const { result } = renderHookWithRouterAndLocation(() => useUrlParams(), ['/?x=1'])
      act(() => {
        result.current.updateParams((p) => p.set('x', '2'), 'replace')
      })
      expect(result.current.search).toContain('x=2')
    })
  })

  describe('mode: push', () => {
    it('push adds a new history entry that navigate(-1) reverses', () => {
      function PushHarness() {
        const { search, updateParams } = useUrlParams()
        const navigate = useNavigate()
        const [step, setStep] = useState<'start' | 'pushed' | 'back'>('start')
        const handled = useRef(false)

        useEffect(() => {
          if (handled.current) return
          if (step === 'pushed') {
            handled.current = true
            updateParams((p) => p.set('dialog', 'open'), 'push')
          } else if (step === 'back') {
            handled.current = true
            navigate(-1)
          }
        }, [step, updateParams, navigate])

        return (
          <div>
            <span data-testid="search">{search}</span>
            <button onClick={() => { handled.current = false; setStep('pushed') }}>
              push
            </button>
            <button onClick={() => { handled.current = false; setStep('back') }}>
              back
            </button>
          </div>
        )
      }

      render(
        <MemoryRouter initialEntries={['/']}>
          <PushHarness />
        </MemoryRouter>,
      )

      expect(screen.getByTestId('search').textContent).toBe('')

      act(() => {
        screen.getByText('push').click()
      })
      expect(screen.getByTestId('search').textContent).toContain('dialog=open')

      act(() => {
        screen.getByText('back').click()
      })
      expect(screen.getByTestId('search').textContent).not.toContain('dialog=open')
    })
  })

  describe('stable identity', () => {
    it('updateParams reference is stable across location.search changes', () => {
      const { result, rerender } = renderHookWithRouterAndLocation(() => useUrlParams(), ['/?a=1'])
      const firstUpdateParams = result.current.updateParams

      act(() => {
        result.current.updateParams((p) => p.set('b', '2'))
      })

      rerender()

      expect(result.current.updateParams).toBe(firstUpdateParams)
    })

    it('updateParams reference is stable across multiple updates', () => {
      const { result } = renderHookWithRouterAndLocation(() => useUrlParams())
      const firstUpdateParams = result.current.updateParams

      act(() => {
        result.current.updateParams((p) => p.set('a', '1'))
      })

      act(() => {
        result.current.updateParams((p) => p.set('b', '2'))
      })

      expect(result.current.updateParams).toBe(firstUpdateParams)
    })

    it('updateParams reference remains stable when no navigation occurs', () => {
      const { result, rerender } = renderHookWithRouterAndLocation(() => useUrlParams())
      const firstUpdateParams = result.current.updateParams

      rerender()

      expect(result.current.updateParams).toBe(firstUpdateParams)
    })
  })

  describe('pending async navigations', () => {
    it('stays on the current route when closing a pushed param before the push loader resolves', async () => {
      installNavigationRequest()
      const loader = createDeferredLoader()

      function Harness() {
        const { search, updateParams, closePushedParams } = useUrlParams()
        const location = useLocation()

        return (
          <div>
            <span data-testid="search">{search}</span>
            <span data-testid="location-search">{location.search}</span>
            <span data-testid="pathname">{location.pathname}</span>
            <button onClick={() => updateParams((p) => p.set('sheet', 'open'), 'push')}>push</button>
            <button onClick={() => closePushedParams((p) => p.delete('sheet'))}>close</button>
          </div>
        )
      }

      const router = createMemoryRouter(
        [
          {
            path: '*',
            element: <Harness />,
            loader: loader.loader,
            hydrateFallbackElement: <div>Loading</div>,
          },
        ],
        { initialEntries: ['/repos/2', '/'], initialIndex: 1 },
      )

      render(<RouterProvider router={router} />)
      await screen.findByTestId('search')
      expect(screen.getByTestId('pathname').textContent).toBe('/')
      expect(screen.getByTestId('location-search').textContent).toBe('')

      loader.defer = true
      act(() => { screen.getByText('push').click() })
      expect(screen.getByTestId('search').textContent).toBe('?sheet=open')
      expect(screen.getByTestId('location-search').textContent).toBe('')

      act(() => { screen.getByText('close').click() })
      expect(screen.getByTestId('search').textContent).toBe('')

      await act(async () => {
        await loader.release()
      })
      await waitFor(() => expect(router.state.navigation.state).toBe('idle'))
      expect(router.state.location.pathname).toBe('/')
      expect(router.state.location.search).toBe('')
      expect(screen.getByTestId('pathname').textContent).toBe('/')
      expect(screen.getByTestId('search').textContent).toBe('')
    })

    it('shares optimistic updates across sibling hooks and settles on the re-pushed param', async () => {
      installNavigationRequest()
      const loader = createDeferredLoader()

      function Harness() {
        const first = useUrlParams()
        const second = useUrlParams()
        const location = useLocation()

        return (
          <div>
            <span data-testid="first-search">{first.search}</span>
            <span data-testid="second-search">{second.search}</span>
            <span data-testid="location-search">{location.search}</span>
            <span data-testid="pathname">{location.pathname}</span>
            <button onClick={() => first.updateParams((p) => p.set('sheet', 'open'), 'push')}>open</button>
            <button onClick={() => first.closePushedParams((p) => p.delete('sheet'))}>close-first</button>
            <button onClick={() => second.updateParams((p) => p.set('panel', '1'), 'push')}>reopen</button>
            <button onClick={() => second.closePushedParams((p) => p.delete('panel'))}>close-second</button>
          </div>
        )
      }

      const router = createMemoryRouter(
        [
          {
            path: '*',
            element: <Harness />,
            loader: loader.loader,
            hydrateFallbackElement: <div>Loading</div>,
          },
        ],
        { initialEntries: ['/repos/2', '/'], initialIndex: 1 },
      )

      render(<RouterProvider router={router} />)
      await screen.findByTestId('first-search')

      act(() => { screen.getByText('open').click() })
      await waitFor(() => expect(screen.getByTestId('location-search').textContent).toBe('?sheet=open'))
      expect(screen.getByTestId('first-search').textContent).toBe('?sheet=open')
      expect(screen.getByTestId('second-search').textContent).toBe('?sheet=open')

      loader.defer = true
      act(() => { screen.getByText('close-first').click() })
      expect(screen.getByTestId('first-search').textContent).toBe('')
      expect(screen.getByTestId('second-search').textContent).toBe('')
      expect(screen.getByTestId('location-search').textContent).toBe('?sheet=open')

      act(() => { screen.getByText('reopen').click() })
      expect(screen.getByTestId('first-search').textContent).toBe('?panel=1')
      expect(screen.getByTestId('second-search').textContent).toBe('?panel=1')
      expect(screen.getByTestId('location-search').textContent).toBe('?sheet=open')

      await act(async () => {
        await loader.release()
      })
      await waitFor(() => expect(router.state.navigation.state).toBe('idle'))
      expect(router.state.location.pathname).toBe('/')
      expect(router.state.location.search).toBe('?panel=1')
      expect(screen.getByTestId('first-search').textContent).toBe('?panel=1')
      expect(screen.getByTestId('second-search').textContent).toBe('?panel=1')
    })

    it('stays on the current route when closing a re-push before its loader resolves', async () => {
      installNavigationRequest()
      const loader = createDeferredLoader()

      function Harness() {
        const first = useUrlParams()
        const second = useUrlParams()
        const location = useLocation()

        return (
          <div>
            <span data-testid="first-search">{first.search}</span>
            <span data-testid="second-search">{second.search}</span>
            <span data-testid="location-search">{location.search}</span>
            <span data-testid="pathname">{location.pathname}</span>
            <button onClick={() => first.updateParams((p) => p.set('sheet', 'open'), 'push')}>open</button>
            <button onClick={() => first.closePushedParams((p) => p.delete('sheet'))}>close-first</button>
            <button onClick={() => second.updateParams((p) => p.set('panel', '1'), 'push')}>reopen</button>
            <button onClick={() => second.closePushedParams((p) => p.delete('panel'))}>close-second</button>
          </div>
        )
      }

      const router = createMemoryRouter(
        [
          {
            path: '*',
            element: <Harness />,
            loader: loader.loader,
            hydrateFallbackElement: <div>Loading</div>,
          },
        ],
        { initialEntries: ['/repos/2', '/'], initialIndex: 1 },
      )

      render(<RouterProvider router={router} />)
      await screen.findByTestId('first-search')

      act(() => { screen.getByText('open').click() })
      await waitFor(() => expect(screen.getByTestId('location-search').textContent).toBe('?sheet=open'))

      loader.defer = true
      act(() => { screen.getByText('close-first').click() })
      act(() => { screen.getByText('reopen').click() })
      expect(screen.getByTestId('first-search').textContent).toBe('?panel=1')
      expect(screen.getByTestId('second-search').textContent).toBe('?panel=1')

      act(() => { screen.getByText('close-second').click() })
      expect(screen.getByTestId('first-search').textContent).toBe('')
      expect(screen.getByTestId('second-search').textContent).toBe('')
      expect(screen.getByTestId('location-search').textContent).toBe('?sheet=open')

      await act(async () => {
        await loader.release()
      })
      await waitFor(() => expect(router.state.navigation.state).toBe('idle'))
      expect(router.state.location.pathname).toBe('/')
      expect(router.state.location.search).toBe('')
      expect(screen.getByTestId('pathname').textContent).toBe('/')
      expect(screen.getByTestId('first-search').textContent).toBe('')
      expect(screen.getByTestId('second-search').textContent).toBe('')
    })
  })
})

interface DeferredLoader {
  defer: boolean
  loader: () => Promise<null>
  release: () => Promise<void>
}

function createDeferredLoader(): DeferredLoader {
  const waiters: Array<() => void> = []
  const control: DeferredLoader = {
    defer: false,
    loader: async () => {
      if (control.defer) {
        await new Promise<void>((resolve) => {
          waiters.push(resolve)
        })
      }
      return null
    },
    release: async () => {
      control.defer = false
      waiters.splice(0).forEach((resolve) => resolve())
      await Promise.resolve()
    },
  }
  return control
}
