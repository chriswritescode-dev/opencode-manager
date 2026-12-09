import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { KeyboardShortcutsProvider } from '@/contexts/KeyboardShortcutsContext'
import { hasOpenOverlay } from '@/lib/overlayFocus'
import { WORKBENCH_FLOATING_Z_BASE } from '@/lib/workbench/workbenchGeometry'
import type { WorkbenchTabInput } from '@/lib/workbench/workbenchReducer'
import { installMatchMedia, installPointerCapture, installWebSocket } from '@/test/browserFakes'
import { renderWithProviders } from '@/test/render'
import { sessionPageRoutes } from '@/test/sessionPage'
import { WorkbenchProvider } from './WorkbenchContext'
import { WorkbenchFloatingLayer } from './WorkbenchFloatingLayer'
import { WorkbenchPaneHostProvider } from './WorkbenchPaneHost'
import { useWorkbench } from './workbench-context'

const INPUT: WorkbenchTabInput = {
  title: 'Chat',
  projectLabel: 'Project',
  repoId: 1,
  serverId: LOCAL_OPENCODE_SERVER_ID,
  directory: '/test/repo',
  sessionId: 'session-1',
}

const SECOND_INPUT: WorkbenchTabInput = {
  ...INPUT,
  title: 'Second chat',
  sessionId: 'session-2',
}

function Harness() {
  const workbench = useWorkbench()

  return (
    <WorkbenchPaneHostProvider>
      <button onClick={() => workbench?.openSession(INPUT, 'floating')}>open first</button>
      <button onClick={() => workbench?.openSession(SECOND_INPUT, 'floating')}>open second</button>
      <span data-testid="tab-count">{workbench?.state.tabs.length ?? 0}</span>
      <WorkbenchFloatingLayer />
    </WorkbenchPaneHostProvider>
  )
}

function renderLayer() {
  return renderWithProviders(
    <KeyboardShortcutsProvider>
      <WorkbenchProvider>
        <Harness />
      </WorkbenchProvider>
    </KeyboardShortcutsProvider>,
    {
      route: '/repos/1/sessions/session-1',
      events: true,
      tts: true,
      fetchRoutes: sessionPageRoutes(),
    },
  )
}

function windowNode(id: string): HTMLElement {
  const node = document.querySelector<HTMLElement>(`[data-workbench-window="${id}"]`)
  if (!node) throw new Error(`window ${id} is missing`)
  return node
}

function titlebar(node: HTMLElement): HTMLElement {
  const bar = node.querySelector<HTMLElement>('[data-workbench-titlebar]')
  if (!bar) throw new Error('titlebar is missing')
  return bar
}

function resizeHandle(node: HTMLElement, direction: string): HTMLElement {
  const handle = node.querySelector<HTMLElement>(`[data-resize-direction="${direction}"]`)
  if (!handle) throw new Error(`resize handle ${direction} is missing`)
  return handle
}

function paneChat(id: string): HTMLElement {
  const pane = windowNode(id).querySelector<HTMLElement>('[data-workbench-pane-chat]')
  if (!pane) throw new Error(`chat pane ${id} is missing`)
  return pane
}

function openFirst() {
  fireEvent.click(screen.getByText('open first'))
  const node = windowNode('wb-1')
  return { node, bar: titlebar(node) }
}

describe('FloatingWindow', () => {
  beforeEach(() => {
    installMatchMedia(false)
    installPointerCapture()
    installWebSocket()
  })

  it('drags the window by its titlebar and keeps the titlebar reachable', async () => {
    renderLayer()
    const { bar } = openFirst()

    fireEvent.pointerDown(bar, { button: 0, pointerId: 1, clientX: 200, clientY: 60 })
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 260, clientY: 100 })
    fireEvent.pointerUp(bar, { pointerId: 1, clientX: 260, clientY: 100 })

    await waitFor(() => expect(windowNode('wb-1').style.left).toBe('124px'))
    expect(windowNode('wb-1').style.top).toBe('88px')

    const nextBar = titlebar(windowNode('wb-1'))
    fireEvent.pointerDown(nextBar, { button: 0, pointerId: 2, clientX: 200, clientY: 60 })
    fireEvent.pointerMove(nextBar, { pointerId: 2, clientX: 200, clientY: -400 })
    fireEvent.pointerUp(nextBar, { pointerId: 2, clientX: 200, clientY: -400 })

    await waitFor(() => expect(windowNode('wb-1').style.top).toBe('0px'))
    expect(Number.parseInt(windowNode('wb-1').style.top, 10)).toBeGreaterThanOrEqual(0)
  })

  it('discards a titlebar drag on pointercancel and ignores further moves', async () => {
    renderLayer()
    const { bar } = openFirst()
    const startLeft = windowNode('wb-1').style.left
    const startTop = windowNode('wb-1').style.top

    fireEvent.pointerDown(bar, { button: 0, pointerId: 7, clientX: 200, clientY: 60 })
    fireEvent.pointerMove(bar, { pointerId: 7, clientX: 300, clientY: 140 })
    fireEvent.pointerCancel(bar, { pointerId: 7, clientX: 300, clientY: 140 })

    expect(windowNode('wb-1').style.left).toBe(startLeft)
    expect(windowNode('wb-1').style.top).toBe(startTop)

    fireEvent.pointerMove(bar, { pointerId: 7, clientX: 480, clientY: 300 })

    expect(windowNode('wb-1').style.left).toBe(startLeft)
    expect(windowNode('wb-1').style.top).toBe(startTop)
  })

  it('resizes from the west edge while pinning the right edge at the minimum width', async () => {
    renderLayer()
    const { node } = openFirst()
    const handle = resizeHandle(node, 'w')

    fireEvent.pointerDown(handle, { button: 0, pointerId: 3, clientX: 200, clientY: 300 })
    fireEvent.pointerMove(handle, { pointerId: 3, clientX: 900, clientY: 300 })
    fireEvent.pointerUp(handle, { pointerId: 3, clientX: 900, clientY: 300 })

    await waitFor(() => expect(windowNode('wb-1').style.width).toBe('360px'))
    expect(windowNode('wb-1').style.left).toBe('424px')
    expect(Number.parseInt(windowNode('wb-1').style.left, 10) + Number.parseInt(windowNode('wb-1').style.width, 10)).toBe(784)
  })

  it('resizes from the north-west corner while pinning the bottom-right corner', async () => {
    renderLayer()
    const { node } = openFirst()
    const handle = resizeHandle(node, 'nw')

    fireEvent.pointerDown(handle, { button: 0, pointerId: 4, clientX: 200, clientY: 200 })
    fireEvent.pointerMove(handle, { pointerId: 4, clientX: 300, clientY: 300 })
    fireEvent.pointerUp(handle, { pointerId: 4, clientX: 300, clientY: 300 })

    await waitFor(() => expect(windowNode('wb-1').style.width).toBe('620px'))
    const resized = windowNode('wb-1')
    expect(resized.style.left).toBe('164px')
    expect(resized.style.top).toBe('148px')
    expect(resized.style.height).toBe('380px')
    expect(Number.parseInt(resized.style.left, 10) + Number.parseInt(resized.style.width, 10)).toBe(784)
    expect(Number.parseInt(resized.style.top, 10) + Number.parseInt(resized.style.height, 10)).toBe(528)
  })

  it('toggles maximize by double-click and by the titlebar button', async () => {
    renderLayer()
    const { bar } = openFirst()

    fireEvent.doubleClick(bar)

    await waitFor(() => expect(screen.getByLabelText('Restore window')).toBeInTheDocument())
    expect(windowNode('wb-1')).toHaveClass('inset-0')

    fireEvent.click(screen.getByLabelText('Restore window'))

    await waitFor(() => expect(screen.getByLabelText('Maximize window')).toBeInTheDocument())
    expect(windowNode('wb-1')).not.toHaveClass('inset-0')
  })

  it('docks the window from the titlebar', async () => {
    renderLayer()
    openFirst()

    fireEvent.click(screen.getByLabelText('Dock window'))

    await waitFor(() => expect(document.querySelector('[data-workbench-window]')).toBeNull())
    expect(screen.getByTestId('tab-count')).toHaveTextContent('1')
  })

  it('closes the window from the titlebar', async () => {
    renderLayer()
    openFirst()

    fireEvent.click(screen.getByLabelText('Close Chat'))

    await waitFor(() => expect(screen.getByTestId('tab-count')).toHaveTextContent('0'))
    expect(document.querySelector('[data-workbench-window]')).toBeNull()
  })

  it('raises a background window when its titlebar is pressed', async () => {
    renderLayer()
    fireEvent.click(screen.getByText('open first'))
    fireEvent.click(screen.getByText('open second'))

    await waitFor(() => expect(document.querySelectorAll('[data-workbench-window]')).toHaveLength(2))
    expect(windowNode('wb-1').style.zIndex).toBe('1')
    expect(windowNode('wb-2').style.zIndex).toBe('2')

    fireEvent.pointerDown(titlebar(windowNode('wb-1')), {
      button: 0,
      pointerId: 5,
      clientX: 100,
      clientY: 30,
    })

    await waitFor(() => expect(windowNode('wb-1').style.zIndex).toBe('2'))
    expect(windowNode('wb-2').style.zIndex).toBe('1')
  })

  it('raises a background window when its pane content is pressed', async () => {
    renderLayer()
    fireEvent.click(screen.getByText('open first'))
    fireEvent.click(screen.getByText('open second'))

    await waitFor(() => expect(document.querySelectorAll('[data-workbench-window]')).toHaveLength(2))
    expect(windowNode('wb-1').style.zIndex).toBe('1')
    expect(windowNode('wb-2').style.zIndex).toBe('2')

    fireEvent.pointerDown(paneChat('wb-1'), { button: 0, pointerId: 6, clientX: 200, clientY: 200 })

    await waitFor(() => expect(windowNode('wb-1').style.zIndex).toBe('2'))
    expect(windowNode('wb-2').style.zIndex).toBe('1')
  })

  it('raises a background window when focus enters its pane content', async () => {
    renderLayer()
    fireEvent.click(screen.getByText('open first'))
    fireEvent.click(screen.getByText('open second'))

    await waitFor(() => expect(document.querySelectorAll('[data-workbench-window]')).toHaveLength(2))
    expect(windowNode('wb-2').style.zIndex).toBe('2')

    fireEvent.focusIn(paneChat('wb-1'))

    await waitFor(() => expect(windowNode('wb-1').style.zIndex).toBe('2'))
    expect(windowNode('wb-2').style.zIndex).toBe('1')
  })

  it('renders the floating layer at z-index 42, below dialog layers', () => {
    renderLayer()
    const layer = document.querySelector<HTMLElement>('[data-workbench-floating-layer]')
    if (!layer) throw new Error('floating layer is missing')

    expect(layer.style.zIndex).toBe(String(WORKBENCH_FLOATING_Z_BASE))
    expect(WORKBENCH_FLOATING_Z_BASE).toBeLessThan(70)
    expect(layer).toHaveClass('overflow-hidden')
  })

  it('leaves Escape unhandled and keeps the window open', async () => {
    renderLayer()
    const { bar } = openFirst()

    const notPrevented = fireEvent.keyDown(bar, { key: 'Escape' })

    expect(notPrevented).toBe(true)
    expect(document.querySelector('[data-workbench-window="wb-1"]')).not.toBeNull()
  })

  it('does not register as an open overlay', async () => {
    renderLayer()
    openFirst()

    await waitFor(() => expect(document.querySelector('[data-session-chat-pane]')).not.toBeNull())
    expect(hasOpenOverlay()).toBe(false)
  })
})
