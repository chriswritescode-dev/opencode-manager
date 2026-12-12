import { useEffect, type ReactNode } from 'react'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { installPointerCapture, installWindowSize } from '@/test/browserFakes'
import { renderWithProviders } from '@/test/render'
import { LocationCatcher } from '@/test/test-components'
import { appRoutes } from '@/test/fixtures/appRoutes'
import { makeRepo } from '@/test/fixtures/api'
import { SwipeNavigationProvider } from '@/contexts/SwipeNavigationContext'
import { useSwipeNavigation } from '@/contexts/swipe-navigation-context'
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

function dragRight(target: Element, fromX = 100, toX = 300) {
  fireEvent.pointerDown(target, { clientX: fromX, clientY: 200, pointerId: 1, button: 0 })
  fireEvent.pointerMove(target, { clientX: toX, clientY: 200, pointerId: 1 })
  fireEvent.pointerUp(target, { clientX: toX, clientY: 200, pointerId: 1 })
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
})
