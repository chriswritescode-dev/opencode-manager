import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useComposerDraftStore } from '@/stores/composerDraftStore'
import { installWindowSize } from '@/test/browserFakes'
import { renderWithProviders } from '@/test/render'
import type { SessionMediaItem } from './sessionMediaIndex'
import { FullscreenMediaViewer } from './FullscreenMediaViewer'

const items: SessionMediaItem[] = [
  { id: 'media:1', kind: 'image', name: 'one.png', mime: 'image/png', src: 'data:image/png;base64,AAAA', time: 2, origin: 'You' },
  { id: 'media:2', kind: 'video', name: 'two.mp4', mime: 'video/mp4', src: 'data:video/mp4;base64,BBBB', time: 1, origin: 'You' },
]

const restorers: Array<() => void> = []

function stubProperty(target: HTMLCanvasElement | HTMLImageElement, key: string, descriptor: PropertyDescriptor): void {
  const original = Object.getOwnPropertyDescriptor(target, key)
  Object.defineProperty(target, key, descriptor)
  restorers.push(() => {
    if (original) {
      Object.defineProperty(target, key, original)
      return
    }
    Reflect.deleteProperty(target, key)
  })
}

function stubCanvas(): void {
  const context = {
    beginPath: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    arc: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    lineCap: 'round',
    lineJoin: 'round',
  }
  stubProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => context,
  })
  stubProperty(HTMLCanvasElement.prototype, 'toBlob', {
    configurable: true,
    value: (callback: BlobCallback) => callback(new Blob(['png'], { type: 'image/png' })),
  })
  stubProperty(HTMLImageElement.prototype, 'naturalWidth', {
    configurable: true,
    get: () => 100,
  })
  stubProperty(HTMLImageElement.prototype, 'naturalHeight', {
    configurable: true,
    get: () => 100,
  })
}

afterEach(() => {
  while (restorers.length > 0) restorers.pop()?.()
})

function renderViewer(overrides: { initialIndex?: number, onClose?: () => void, onAddedToPrompt?: () => void } = {}) {
  installWindowSize(390)
  return renderWithProviders(
    <FullscreenMediaViewer
      open
      items={items}
      initialIndex={overrides.initialIndex ?? 0}
      sessionId="session-1"
      onClose={overrides.onClose ?? (() => undefined)}
      onAddedToPrompt={overrides.onAddedToPrompt}
    />,
  )
}

function swipe(fromX: number, toX: number): void {
  const surface = screen.getByRole('group', { name: 'Media viewer' })
  fireEvent.pointerDown(surface, { clientX: fromX, clientY: 100, pointerId: 1 })
  fireEvent.pointerMove(surface, { clientX: (fromX + toX) / 2, clientY: 100, pointerId: 1 })
  fireEvent.pointerMove(surface, { clientX: toX, clientY: 100, pointerId: 1 })
  fireEvent.pointerUp(surface, { clientX: toX, clientY: 100, pointerId: 1 })
}

function tap(x: number, y: number): void {
  const surface = screen.getByRole('group', { name: 'Media viewer' })
  fireEvent.pointerDown(surface, { clientX: x, clientY: y, pointerId: 1 })
  fireEvent.pointerUp(surface, { clientX: x, clientY: y, pointerId: 1 })
}

describe('FullscreenMediaViewer', () => {
  it('moves to the next and previous item by swipe', async () => {
    renderViewer()

    expect(screen.getByText('1 of 2')).toBeInTheDocument()
    expect(screen.getByText('one.png')).toBeInTheDocument()

    swipe(300, 200)
    expect(await screen.findByText('2 of 2')).toBeInTheDocument()
    expect(screen.getByText('two.mp4')).toBeInTheDocument()

    swipe(100, 220)
    expect(await screen.findByText('1 of 2')).toBeInTheDocument()
    expect(screen.getByText('one.png')).toBeInTheDocument()
  })

  it('offers drawing only on images', async () => {
    renderViewer()

    expect(screen.getByRole('button', { name: 'Draw on image' })).toBeInTheDocument()

    swipe(300, 200)
    await screen.findByText('2 of 2')
    expect(screen.queryByRole('button', { name: 'Draw on image' })).not.toBeInTheDocument()
  })

  it('zooms on double tap and returns to fit', () => {
    renderViewer()
    const image = screen.getByRole('img', { name: 'one.png' })

    tap(200, 200)
    tap(200, 200)
    expect(image).toHaveStyle({ transform: 'translate(0px, 0px) scale(2)' })

    tap(200, 200)
    tap(200, 200)
    expect(image).toHaveStyle({ transform: 'translate(0px, 0px) scale(1)' })
  })

  it('enqueues one annotated PNG and closes the viewer and sheet', async () => {
    stubCanvas()
    const onClose = vi.fn()
    const onAddedToPrompt = vi.fn()
    const user = userEvent.setup()
    renderViewer({ onClose, onAddedToPrompt })

    await user.click(screen.getByRole('button', { name: 'Draw on image' }))
    await user.click(screen.getByRole('button', { name: 'Add to Prompt' }))

    await waitFor(() => expect(onAddedToPrompt).toHaveBeenCalledTimes(1))
    expect(onClose).toHaveBeenCalledTimes(1)
    const queued = useComposerDraftStore.getState().incoming['session-1']
    expect(queued).toHaveLength(1)
    expect(queued?.[0]).toMatchObject({
      filename: 'annotated-image.png',
      mime: 'image/png',
    })
    expect(queued?.[0]?.dataUrl.startsWith('data:image/png')).toBe(true)
  })
})
