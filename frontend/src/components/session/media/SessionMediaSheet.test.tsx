import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SessionMessageInfo } from '@opencode-manager/shared/opencode'
import { openCodeEventStream, TestEventStreamTransport } from '@/lib/opencode-event-stream'
import { installWindowSize } from '@/test/browserFakes'
import { renderWithProviders } from '@/test/render'
import type { FetchRouteResult, RecordedFetchRequest } from '@/test/fetchFake'
import { SessionMediaSheet } from './SessionMediaSheet'

const sessionId = 'session-1'
const directory = '/repo'

const messages: SessionMessageInfo[] = [
  {
    id: 'user-1',
    type: 'user',
    text: 'Look at [the page](https://example.com/page)',
    time: { created: new Date(2026, 11, 2).getTime() },
    files: [
      {
        data: 'aW1hZ2U=',
        mime: 'image/png',
        source: { type: 'inline' },
        name: 'shot.png',
      },
      {
        data: 'aGVsbG8=',
        mime: 'text/plain',
        source: { type: 'inline' },
        name: 'notes.txt',
      },
    ],
  },
]

interface SheetResponseOptions {
  backfill?: boolean
  failBackfillPage?: number
}

function respond(request: RecordedFetchRequest, options: SheetResponseOptions): FetchRouteResult {
  if (request.method === 'GET' && request.path.endsWith('/message')) {
    if (request.searchParams.get('limit') === '80') {
      if (!options.backfill) return { json: { data: [], cursor: {} } }
      const cursor = request.searchParams.get('cursor')
      const page = cursor ? Number(cursor.replace('page-', '')) : 1
      if (options.failBackfillPage === page) {
        return { status: 500, json: { error: 'backfill failed' } }
      }
      return { json: { data: [], cursor: { next: `page-${page + 1}` } } }
    }
    return { json: { data: messages, cursor: {} } }
  }
  if (request.method === 'GET' && request.path.endsWith('/inbox')) {
    return { json: { data: [] } }
  }
  if (request.method === 'GET' && request.path.endsWith('/session/active')) {
    return { json: { data: {} } }
  }
  return { status: 404, json: {} }
}

function renderSheet(options: SheetResponseOptions = {}) {
  installWindowSize(390)
  return renderWithProviders(
    <SessionMediaSheet
      open
      onClose={() => undefined}
      sessionId={sessionId}
      directory={directory}
    />,
    {
      route: `/repos/1/sessions/${sessionId}?dialog=media`,
      fetchFallback: (request) => respond(request, options),
    },
  )
}

function mediaPageRequests(fetchFake: ReturnType<typeof renderSheet>['fetchFake']) {
  return fetchFake
    .findRequests('GET', /\/message$/)
    .filter((request) => request.searchParams.get('limit') === '80')
}

describe('SessionMediaSheet', () => {
  beforeEach(() => {
    openCodeEventStream.setTransport(new TestEventStreamTransport())
  })

  it('switches tabs by tap and by swipe', async () => {
    const user = userEvent.setup()
    renderSheet()

    expect(await screen.findByRole('button', { name: 'Open shot.png' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Grid view' })).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Files' }))
    expect(screen.getByRole('tab', { name: 'Files' })).toHaveAttribute('data-state', 'active')
    expect(screen.getByRole('button', { name: 'Grid view' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'List view' })).toBeInTheDocument()
    expect(screen.getByText('notes.txt')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Media' }))
    const content = screen.getByRole('group', { name: 'Media content' })
    fireEvent.pointerDown(content, { clientX: 300, clientY: 100 })
    fireEvent.pointerUp(content, { clientX: 200, clientY: 104 })
    expect(screen.getByRole('tab', { name: 'Files' })).toHaveAttribute('data-state', 'active')

    fireEvent.pointerDown(content, { clientX: 100, clientY: 100 })
    fireEvent.pointerUp(content, { clientX: 210, clientY: 100 })
    expect(screen.getByRole('tab', { name: 'Media' })).toHaveAttribute('data-state', 'active')
  })

  it('suppresses the click that ends a tab-switching swipe', async () => {
    renderSheet()

    const tile = await screen.findByRole('button', { name: 'Open shot.png' })
    const content = screen.getByRole('group', { name: 'Media content' })
    expect(content).toHaveClass('touch-pan-y')

    fireEvent.pointerDown(content, { clientX: 100, clientY: 100 })
    fireEvent.pointerUp(content, { clientX: 200, clientY: 100 })
    fireEvent.click(tile)

    expect(screen.queryByRole('dialog', { name: 'shot.png' })).not.toBeInTheDocument()
  })

  it('opens the fullscreen viewer above the sheet and returns to it on close', async () => {
    const user = userEvent.setup()
    renderSheet()

    await user.click(await screen.findByRole('button', { name: 'Open shot.png' }))

    const viewer = await screen.findByRole('dialog', { name: 'shot.png' })
    expect(viewer).toHaveClass('z-[300]')
    expect(screen.getByRole('button', { name: 'Close viewer' })).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Session media', hidden: true })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Close viewer' }))

    expect(screen.queryByRole('dialog', { name: 'shot.png' })).not.toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Session media' })).toBeInTheDocument()
  })

  it('keeps the grid and list toggle and layout on every tab', async () => {
    const user = userEvent.setup()
    renderSheet()

    expect(await screen.findByRole('button', { name: 'Open shot.png' })).toHaveClass('aspect-square')
    expect(screen.getByRole('button', { name: 'Grid view' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'false')

    await user.click(screen.getByRole('button', { name: 'List view' }))
    expect(screen.getByRole('button', { name: 'Open shot.png' })).not.toHaveClass('aspect-square')

    await user.click(screen.getByRole('tab', { name: 'Files' }))
    expect(screen.getByRole('button', { name: 'Grid view' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('notes.txt')).not.toHaveClass('font-medium')

    await user.click(screen.getByRole('button', { name: 'Grid view' }))
    expect(screen.getByRole('button', { name: 'Grid view' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('notes.txt')).toHaveClass('font-medium')

    await user.click(screen.getByRole('tab', { name: 'Links' }))
    expect(screen.getByRole('button', { name: 'Grid view' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('link', { name: /example\.com/ })).toHaveClass('min-h-24')

    await user.click(screen.getByRole('button', { name: 'List view' }))
    expect(screen.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('link', { name: /example\.com/ })).toHaveClass('min-h-11')
  })

  it('stops backfilling after 8 pages', async () => {
    const { fetchFake } = renderSheet({ backfill: true })

    await waitFor(() => expect(mediaPageRequests(fetchFake)).toHaveLength(8))
    expect(await screen.findByText('Showing the newest media')).toBeInTheDocument()
    expect(mediaPageRequests(fetchFake)).toHaveLength(8)
  })

  it('stops backfilling when a page fails and retries only on demand', async () => {
    const user = userEvent.setup()
    const { fetchFake } = renderSheet({ backfill: true, failBackfillPage: 2 })

    expect(await screen.findByText('Could not load older media')).toBeInTheDocument()
    const settledCount = mediaPageRequests(fetchFake).length
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(mediaPageRequests(fetchFake)).toHaveLength(settledCount)

    await user.click(screen.getByRole('button', { name: 'Retry' }))

    await waitFor(() => expect(mediaPageRequests(fetchFake)).toHaveLength(settledCount + 1))
    expect(screen.getByText('Could not load older media')).toBeInTheDocument()
  })
})
