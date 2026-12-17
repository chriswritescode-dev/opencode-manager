import { useEffect, type ReactNode } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it } from 'vitest'
import { createTouchEvent, installNavigationRequest, installPointerCapture, installWindowSize } from '@/test/browserFakes'
import { createTestQueryClient, renderWithProviders } from '@/test/render'
import { LocationCatcher } from '@/test/test-components'
import { appRoutes } from '@/test/fixtures/appRoutes'
import { makeAuthConfig, makeAuthSession, makeRepo, makeSettingsResponse } from '@/test/fixtures/api'
import { createFetchFake } from '@/test/fetchFake'
import { AuthProvider } from '@/contexts/AuthContext'
import { EventProvider } from '@/contexts/EventContext'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { openCodeEventStream, TestEventStreamTransport } from '@/lib/opencode-event-stream'
import { SwipeNavigationProvider } from '@/contexts/SwipeNavigationContext'
import { useSwipeNavigation } from '@/contexts/swipe-navigation-context'
import { DrawerTriggerButton } from './DrawerTriggerButton'
import { MobileDrawerShell } from './MobileDrawerShell'

const repo = makeRepo({ id: 1, name: 'Demo', fullPath: '/repos/demo', localPath: 'repos/demo' })

function BackTargetSetter({ target }: { target: string }) {
  const swipeNav = useSwipeNavigation()

  useEffect(() => {
    swipeNav?.setBackTarget(target)
    return () => swipeNav?.setBackTarget(null)
  }, [swipeNav, target])

  return null
}

interface RenderShellOptions {
  route?: string
  width?: number
  children?: ReactNode
  backTarget?: string
}

function renderShell({ route = '/', width = 375, children, backTarget }: RenderShellOptions = {}) {
  installWindowSize(width)
  installPointerCapture()
  const capturedSearch = { current: '' }
  const capturedPathname = { current: '' }

  const tree = (
    <>
      <LocationCatcher capturedSearch={capturedSearch} capturedPathname={capturedPathname} />
      {backTarget ? <BackTargetSetter target={backTarget} /> : null}
      <MobileDrawerShell>
        {children ?? <div data-testid="app-content">content</div>}
      </MobileDrawerShell>
    </>
  )

  const result = renderWithProviders(
    backTarget ? <SwipeNavigationProvider>{tree}</SwipeNavigationProvider> : tree,
    {
      auth: 'authenticated',
      events: true,
      initialEntries: [route],
      fetchRoutes: appRoutes({ repos: [repo], sessions: [] }),
    },
  )

  return { ...result, capturedSearch, capturedPathname }
}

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

interface RenderAsyncShellOptions {
  route?: string
  initialEntries?: string[]
  initialIndex?: number
  children?: ReactNode
}

function renderAsyncShell({
  route = '/',
  initialEntries,
  initialIndex,
  children,
}: RenderAsyncShellOptions = {}) {
  installWindowSize(375)
  installPointerCapture()
  installNavigationRequest()
  const loader = createDeferredLoader()
  const capturedSearch = { current: '' }
  const capturedPathname = { current: '' }
  const fetchFake = createFetchFake([
    { method: 'GET', path: '/api/auth/get-session', respond: () => ({ json: makeAuthSession() }) },
    { method: 'GET', path: '/api/auth-info/config', respond: () => ({ json: makeAuthConfig() }) },
    { method: 'GET', path: '/api/settings', respond: () => ({ json: makeSettingsResponse() }) },
    ...appRoutes({ repos: [repo], sessions: [] }),
  ])
  fetchFake.install()
  openCodeEventStream.setTransport(new TestEventStreamTransport())
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <AuthProvider>
            <EventProvider>
              <ThemeProvider>
                <LocationCatcher capturedSearch={capturedSearch} capturedPathname={capturedPathname} />
                <MobileDrawerShell>
                  {children ?? <div data-testid="app-content">content</div>}
                </MobileDrawerShell>
              </ThemeProvider>
            </EventProvider>
          </AuthProvider>
        ),
        loader: loader.loader,
        hydrateFallbackElement: <div>Loading</div>,
      },
    ],
    initialIndex === undefined
      ? { initialEntries: initialEntries ?? [route] }
      : { initialEntries: initialEntries ?? [route], initialIndex },
  )
  const result = render(
    <QueryClientProvider client={createTestQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { ...result, router, loader, capturedSearch, capturedPathname }
}

function dragRight(target: Element, fromX = 100, toX = 300) {
  fireEvent.pointerDown(target, { clientX: fromX, clientY: 200, pointerId: 1, button: 0 })
  fireEvent.pointerMove(target, { clientX: toX, clientY: 200, pointerId: 1 })
  fireEvent.pointerUp(target, { clientX: toX, clientY: 200, pointerId: 1 })
}

function installStandalone(): void {
  Object.defineProperty(navigator, 'standalone', { configurable: true, value: true })
}

function touchStartAt(target: Element, clientX: number, touchCount = 1): TouchEvent {
  const points = Array.from({ length: touchCount }, (_, index) => ({ clientX: clientX + index, clientY: 200 }))
  const event = createTouchEvent('touchstart', points)
  target.dispatchEvent(event)
  return event
}

describe('MobileDrawerShell', () => {
  it('renders the app without drawer DOM on desktop', () => {
    renderShell({ width: 1024 })

    expect(screen.getByTestId('app-content')).toBeInTheDocument()
    expect(document.querySelector('[data-drawer-card]')).toBeNull()
    expect(document.querySelector('[data-drawer-scrim]')).toBeNull()
  })

  it('opens the drawer and records it in the url after a right drag', async () => {
    const { capturedSearch } = renderShell()

    dragRight(screen.getByTestId('app-content'))

    await waitFor(() => expect(capturedSearch.current).toContain('mobileTab=drawer'))
  })

  it('does not open the drawer from a horizontally scrolled container', async () => {
    const { capturedSearch } = renderShell({
      children: (
        <pre data-testid="scrollable">
          content
        </pre>
      ),
    })
    const scrollable = screen.getByTestId('scrollable')
    Object.defineProperty(scrollable, 'scrollWidth', { configurable: true, value: 400 })
    Object.defineProperty(scrollable, 'clientWidth', { configurable: true, value: 200 })
    Object.defineProperty(scrollable, 'scrollLeft', { configurable: true, value: 40 })
    scrollable.style.overflowX = 'auto'

    dragRight(scrollable)

    expect(capturedSearch.current).not.toContain('mobileTab=drawer')
  })

  it('exposes the open drawer as a modal dialog and makes the card inert', () => {
    renderShell({ route: '/?mobileTab=drawer' })

    const dialog = screen.getByRole('dialog', { name: 'Sessions' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(document.querySelector('[data-drawer-card]')).toHaveAttribute('inert')
  })

  it('closes the drawer on escape', async () => {
    const { capturedSearch } = renderShell({ route: '/?mobileTab=drawer' })

    fireEvent.keyDown(document, { key: 'Escape' })

    await waitFor(() => expect(capturedSearch.current).not.toContain('mobileTab=drawer'))
  })

  it('closes the drawer when the scrim is tapped', async () => {
    const { capturedSearch } = renderShell({ route: '/?mobileTab=drawer' })

    const scrim = document.querySelector('[data-drawer-scrim]')
    if (!scrim) throw new Error('scrim not rendered')
    fireEvent.click(scrim)

    await waitFor(() => expect(capturedSearch.current).not.toContain('mobileTab=drawer'))
  })

  it('closes the drawer on a leftward drag', async () => {
    const { capturedSearch } = renderShell({ route: '/?mobileTab=drawer' })
    const scrim = document.querySelector('[data-drawer-scrim]')
    if (!scrim) throw new Error('scrim not rendered')
    expect(scrim).toHaveClass('touch-pan-y')

    fireEvent.pointerDown(scrim, { clientX: 340, clientY: 200, pointerId: 1, button: 0 })
    fireEvent.pointerMove(scrim, { clientX: 200, clientY: 200, pointerId: 1 })
    fireEvent.pointerUp(scrim, { clientX: 200, clientY: 200, pointerId: 1 })

    await waitFor(() => expect(capturedSearch.current).not.toContain('mobileTab=drawer'))
  })

  it('closes the drawer on a leftward drag that starts inside the drawer body', async () => {
    const { capturedSearch } = renderShell({ route: '/?mobileTab=drawer' })
    const dialog = screen.getByRole('dialog', { name: 'Sessions' })
    const body = dialog.querySelector('.overflow-y-auto')
    if (!body) throw new Error('drawer body not rendered')
    expect(body).toHaveClass('touch-pan-y')

    fireEvent.pointerDown(body, { clientX: 200, clientY: 300, pointerId: 1, button: 0 })
    fireEvent.pointerMove(body, { clientX: 120, clientY: 300, pointerId: 1 })
    fireEvent.pointerUp(body, { clientX: 30, clientY: 300, pointerId: 1 })

    await waitFor(() => expect(capturedSearch.current).not.toContain('mobileTab=drawer'))
  })

  it('navigates to the back target instead of opening when one is set', async () => {
    const backTarget = '/repos/1/sessions/ses_parent'
    const { capturedPathname, capturedSearch } = renderShell({
      route: '/repos/1/sessions/ses_child',
      backTarget,
    })

    dragRight(screen.getByTestId('app-content'))

    await waitFor(() => expect(capturedPathname.current).toBe(backTarget))
    expect(capturedSearch.current).not.toContain('mobileTab=drawer')
  })

  describe('left edge touch guard', () => {
    afterEach(() => {
      Reflect.deleteProperty(navigator, 'standalone')
    })

    it('prevents the native back gesture on an edge touchstart in standalone mode', () => {
      installStandalone()
      renderShell()

      const event = touchStartAt(screen.getByTestId('app-content'), 12)

      expect(event.defaultPrevented).toBe(true)
    })

    it('opens the drawer when dragging right from the left edge in standalone mode', async () => {
      installStandalone()
      const { capturedSearch } = renderShell()
      const content = screen.getByTestId('app-content')

      touchStartAt(content, 12)
      dragRight(content, 12, 300)

      await waitFor(() => expect(capturedSearch.current).toContain('mobileTab=drawer'))
    })

    it('leaves edge touchstarts alone outside standalone mode', () => {
      renderShell()

      const event = touchStartAt(screen.getByTestId('app-content'), 12)

      expect(event.defaultPrevented).toBe(false)
    })

    it('ignores touchstarts past the left edge', () => {
      installStandalone()
      renderShell()

      const event = touchStartAt(screen.getByTestId('app-content'), 40)

      expect(event.defaultPrevented).toBe(false)
    })

    it('ignores edge touchstarts on interactive targets', () => {
      installStandalone()
      renderShell({ children: <button data-testid="edge-button">tap</button> })

      const event = touchStartAt(screen.getByTestId('edge-button'), 12)

      expect(event.defaultPrevented).toBe(false)
    })

    it('ignores edge touchstarts inside ignored regions', () => {
      installStandalone()
      renderShell({ children: <div data-drawer-gesture="ignore" data-testid="ignored-region">content</div> })

      const event = touchStartAt(screen.getByTestId('ignored-region'), 12)

      expect(event.defaultPrevented).toBe(false)
    })

    it('ignores multi-touch touchstarts at the left edge', () => {
      installStandalone()
      renderShell()

      const event = touchStartAt(screen.getByTestId('app-content'), 12, 2)

      expect(event.defaultPrevented).toBe(false)
    })
  })

  it('closes an optimistic swipe-open without popping history while the open loader is pending', async () => {
    const { router, loader, capturedSearch, capturedPathname } = renderAsyncShell({
      initialEntries: ['/repos/2', '/'],
      initialIndex: 1,
    })
    const content = await screen.findByTestId('app-content')
    loader.defer = true

    dragRight(content)
    expect(screen.getByRole('dialog', { name: 'Sessions' })).toBeInTheDocument()
    const scrim = document.querySelector<HTMLElement>('[data-drawer-scrim]')
    if (!scrim) throw new Error('scrim not rendered')
    fireEvent.pointerDown(scrim, { clientX: 340, clientY: 200, pointerId: 1, button: 0 })
    fireEvent.pointerUp(scrim, { clientX: 340, clientY: 200, pointerId: 1 })
    fireEvent.click(scrim)

    const card = document.querySelector<HTMLElement>('[data-drawer-card]')
    if (!card) throw new Error('card not rendered')
    expect(card.style.transform).toBe('translateX(0px)')
    expect(card.style.transition).toBe('transform 200ms ease-out')
    expect(card).toHaveClass('rounded-2xl')
    expect(scrim).toHaveClass('pointer-events-none')
    expect(screen.queryByRole('dialog', { name: 'Sessions' })).toBeNull()

    await act(async () => {
      await loader.release()
    })
    await waitFor(() => expect(router.state.navigation.state).toBe('idle'))
    expect(router.state.location.pathname).toBe('/')
    expect(router.state.location.search).toBe('')
    expect(capturedPathname.current).toBe('/')
    expect(capturedSearch.current).toBe('')
  })

  it('reopens the drawer from the trigger while a close loader is pending', async () => {
    const { router, loader, capturedSearch, capturedPathname } = renderAsyncShell({
      children: <DrawerTriggerButton />,
    })
    const trigger = await screen.findByRole('button', { name: 'Open sessions' })
    fireEvent.click(trigger)
    await waitFor(() => expect(capturedSearch.current).toContain('mobileTab=drawer'))
    await waitFor(() => expect(router.state.navigation.state).toBe('idle'))

    loader.defer = true
    fireEvent.click(screen.getByRole('button', { name: 'Close sessions' }))

    const closedCard = document.querySelector<HTMLElement>('[data-drawer-card]')
    if (!closedCard) throw new Error('card not rendered')
    expect(closedCard.style.transform).toBe('translateX(0px)')
    expect(screen.queryByRole('dialog', { name: 'Sessions' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Open sessions' }))

    const reopenedCard = document.querySelector<HTMLElement>('[data-drawer-card]')
    if (!reopenedCard) throw new Error('card not rendered')
    expect(screen.getByRole('dialog', { name: 'Sessions' })).toBeInTheDocument()
    expect(reopenedCard.style.transform).toBe('translateX(292.5px)')

    await act(async () => {
      await loader.release()
    })
    await waitFor(() => expect(router.state.navigation.state).toBe('idle'))
    expect(router.state.location.pathname).toBe('/')
    expect(router.state.location.search).toBe('?mobileTab=drawer')
    expect(capturedPathname.current).toBe('/')
    expect(capturedSearch.current).toBe('?mobileTab=drawer')
    expect(screen.getByRole('dialog', { name: 'Sessions' })).toBeInTheDocument()
  })

  it('keeps the swipe-open transform while an async route loader is pending', async () => {
    const { loader, capturedSearch } = renderAsyncShell()
    const content = await screen.findByTestId('app-content')
    loader.defer = true

    dragRight(content)

    const card = document.querySelector<HTMLElement>('[data-drawer-card]')
    const scrim = document.querySelector<HTMLElement>('[data-drawer-scrim]')
    const drawer = screen.getByRole('dialog', { name: 'Sessions' })
    if (!card || !scrim) throw new Error('drawer not rendered')
    expect(card.style.transform).toBe('translateX(292.5px)')
    expect(card.style.transition).toBe('transform 200ms ease-out')
    expect(scrim.style.transform).toBe('translateX(292.5px)')
    expect(scrim.style.opacity).toBe('1')
    expect(drawer.style.transition).toBe('transform 200ms ease-out, opacity 200ms ease-out')

    await act(async () => {
      await loader.release()
    })
    await waitFor(() => expect(capturedSearch.current).toContain('mobileTab=drawer'))
    const settledCard = document.querySelector<HTMLElement>('[data-drawer-card]')
    if (!settledCard) throw new Error('card not rendered')
    expect(settledCard.style.transform).toBe('translateX(292.5px)')
  })

  it('keeps the close animation state while an async route loader is pending', async () => {
    const { loader, capturedSearch } = renderAsyncShell()
    const content = await screen.findByTestId('app-content')
    dragRight(content)
    await waitFor(() => expect(capturedSearch.current).toContain('mobileTab=drawer'))

    loader.defer = true
    const scrim = document.querySelector<HTMLElement>('[data-drawer-scrim]')
    if (!scrim) throw new Error('scrim not rendered')
    fireEvent.pointerDown(scrim, { clientX: 340, clientY: 200, pointerId: 1, button: 0 })
    fireEvent.pointerMove(scrim, { clientX: 200, clientY: 200, pointerId: 1 })
    fireEvent.pointerUp(scrim, { clientX: 200, clientY: 200, pointerId: 1 })

    const card = document.querySelector<HTMLElement>('[data-drawer-card]')
    const pendingScrim = document.querySelector<HTMLElement>('[data-drawer-scrim]')
    if (!card || !pendingScrim) throw new Error('drawer not rendered')
    expect(card.style.transform).toBe('translateX(0px)')
    expect(card.style.transition).toBe('transform 200ms ease-out')
    expect(card).toHaveClass('rounded-2xl')
    expect(pendingScrim.style.transform).toBe('translateX(0px)')
    expect(pendingScrim.style.opacity).toBe('0')
    expect(pendingScrim).toHaveClass('pointer-events-none')

    await act(async () => {
      await loader.release()
    })
    await waitFor(() => expect(capturedSearch.current).not.toContain('mobileTab=drawer'))
    const settledCard = document.querySelector<HTMLElement>('[data-drawer-card]')
    if (!settledCard) throw new Error('card not rendered')
    fireEvent.transitionEnd(settledCard, { propertyName: 'transform' })
    expect(settledCard.style.transform).toBe('')
    expect(settledCard).not.toHaveClass('rounded-2xl')
  })

  it('snaps a short right drag back to closed with a transition', async () => {
    renderShell()
    const content = screen.getByTestId('app-content')
    fireEvent.pointerDown(content, { clientX: 100, clientY: 200, pointerId: 1, button: 0 })
    await new Promise((resolve) => setTimeout(resolve, 60))
    fireEvent.pointerMove(content, { clientX: 112, clientY: 200, pointerId: 1 })
    fireEvent.pointerUp(content, { clientX: 112, clientY: 200, pointerId: 1 })

    const card = document.querySelector<HTMLElement>('[data-drawer-card]')
    if (!card) throw new Error('card not rendered')
    expect(card.style.transform).toBe('translateX(0px)')
    expect(card.style.transition).toBe('transform 200ms ease-out')

    fireEvent.transitionEnd(card, { propertyName: 'transform' })
    expect(card.style.transform).toBe('')
  })

  it('does not apply transform on a simple tap', () => {
    renderShell()
    const content = screen.getByTestId('app-content')
    const card = document.querySelector<HTMLElement>('[data-drawer-card]')
    if (!card) throw new Error('card not rendered')

    fireEvent.pointerDown(content, { clientX: 100, clientY: 200, pointerId: 1, button: 0 })
    expect(card.style.transform).toBe('')
    fireEvent.pointerUp(content, { clientX: 100, clientY: 200, pointerId: 1 })
    expect(card.style.transform).toBe('')
  })

  it('does not round the closed card during a leftward horizontal drag', () => {
    renderShell()
    const content = screen.getByTestId('app-content')
    const card = document.querySelector<HTMLElement>('[data-drawer-card]')
    if (!card) throw new Error('card not rendered')

    fireEvent.pointerDown(content, { clientX: 330, clientY: 200, pointerId: 1, button: 0 })
    fireEvent.pointerMove(content, { clientX: 180, clientY: 200, pointerId: 1 })

    expect(card.style.transform).toBe('translateX(0px)')
    expect(card).not.toHaveClass('rounded-2xl')
    expect(card).not.toHaveClass('overflow-hidden')

    fireEvent.pointerUp(content, { clientX: 180, clientY: 200, pointerId: 1 })
  })

  it('disables transitions and tracks scrim opacity during a horizontal drag', () => {
    renderShell({ route: '/?mobileTab=drawer' })
    const scrim = document.querySelector<HTMLElement>('[data-drawer-scrim]')
    const card = document.querySelector<HTMLElement>('[data-drawer-card]')
    const dialog = screen.getByRole('dialog', { name: 'Sessions' })
    if (!scrim || !card) throw new Error('drawer not rendered')
    fireEvent.pointerDown(scrim, { clientX: 340, clientY: 200, pointerId: 1, button: 0 })
    fireEvent.pointerMove(scrim, { clientX: 200, clientY: 200, pointerId: 1 })

    expect(card.style.transition).toBe('')
    expect(scrim.style.transition).toBe('')
    expect(dialog.style.transition).toBe('')
    expect(Number(scrim.style.opacity)).toBeCloseTo(152.5 / 292.5, 5)
  })
})
