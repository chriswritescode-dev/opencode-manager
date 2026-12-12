import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { connectTestEventStream, renderWithProviders } from '@/test/render'
import { LocationCatcher } from '@/test/test-components'
import { permissionAsked } from '@/test/fixtures/events'
import { makeSession } from '@/test/fixtures/api'
import { useSessionAttentionStore } from '@/stores/sessionAttentionStore'
import { useSessionStatus } from '@/stores/sessionStatusStore'
import { MobileSessionHeader } from './MobileSessionHeader'
import { renderSessionPage } from '@/test/sessionPage'
import { installWindowSize } from '@/test/browserFakes'
import type { FetchRoute, RecordedFetchRequest } from '@/test/fetchFake'
import type { PermissionRequest } from '@opencode-manager/shared/opencode'

const baseRoutes: FetchRoute[] = [
  { method: 'GET', path: '/api/opencode/api/permission/request', respond: () => ({ json: { data: [] } }) },
  { method: 'GET', path: '/api/opencode/api/form', respond: () => ({ json: { data: [] } }) },
  { method: 'GET', path: '/api/opencode/api/shell', respond: () => ({ json: { data: [] } }) },
  { method: 'GET', path: '/api/opencode/api/session/active', respond: () => ({ json: { data: {} } }) },
  {
    method: 'GET',
    path: '/api/opencode/api/session/:sessionId',
    respond: (request: RecordedFetchRequest, params: Record<string, string>) => ({
      json: {
        data: makeSession({
          id: params.sessionId,
          title: params.sessionId,
          parentID: params.sessionId === 'ses_parent' ? 'ses_root' : undefined,
          location: { directory: '/test/repo' },
        }),
      },
    }),
  },
]

interface HarnessOptions {
  sessionId?: string
  title?: string
  projectName?: string
  isBusy?: boolean
  parentID?: string
  onOpenDetails?: () => void
  onBackToParent?: () => void
}

function renderHeader(options: HarnessOptions = {}) {
  const capturedPathname = { current: '' }
  const capturedSearch = { current: '' }
  const result = renderWithProviders(
    <Routes>
      <Route
        path="*"
        element={
          <>
            <LocationCatcher capturedPathname={capturedPathname} capturedSearch={capturedSearch} />
            <MobileSessionHeader
              sessionId={options.sessionId ?? 'ses_current'}
              title={options.title ?? 'Fix the header'}
              projectName={options.projectName ?? 'oc-manager'}
              isBusy={options.isBusy ?? false}
              parentID={options.parentID}
              repoId={1}
              onOpenDetails={options.onOpenDetails ?? (() => {})}
              onBackToParent={options.onBackToParent ?? (() => {})}
            />
          </>
        }
      />
    </Routes>,
    {
      route: '/repos/1/sessions/ses_current',
      events: true,
      fetchRoutes: baseRoutes,
    },
  )
  return { ...result, capturedPathname, capturedSearch }
}

function publishOtherSession(): void {
  useSessionAttentionStore.getState().publishLive({
    serverId: LOCAL_OPENCODE_SERVER_ID,
    unreadCount: 0,
    needsInputCount: 0,
    sessions: { ses_other: { title: 'Other chat', path: '/repos/1/sessions/ses_other' } },
  })
}

describe('MobileSessionHeader', () => {
  beforeEach(() => {
    vi.useRealTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the title capsule and opens the session details', () => {
    const onOpenDetails = vi.fn()
    renderHeader({ onOpenDetails })

    expect(screen.getByText('Fix the header')).toBeInTheDocument()
    expect(screen.getByText('oc-manager')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Session details: Fix the header' }))

    expect(onOpenDetails).toHaveBeenCalledTimes(1)
  })

  it('pulses an untitled title while the session is busy', () => {
    renderHeader({ title: '', isBusy: true })

    expect(screen.getByText('Untitled Session')).toHaveClass('animate-pulse')
  })

  it('shows the warning badge when another session needs input', async () => {
    const { eventStream } = renderHeader()
    await connectTestEventStream(eventStream)

    const permission: PermissionRequest = {
      id: 'permission-1',
      sessionID: 'ses_other',
      action: 'bash',
      resources: ['npm test'],
      metadata: {},
    }
    act(() => eventStream?.message(permissionAsked(permission)))

    expect(await screen.findByTestId('drawer-attention-badge')).toHaveClass('bg-warning')
  })

  it('shows the info badge when sessions are unread and nothing needs input', () => {
    useSessionAttentionStore.getState().publishLive({
      serverId: LOCAL_OPENCODE_SERVER_ID,
      unreadCount: 1,
      needsInputCount: 0,
      sessions: {},
    })

    renderHeader()

    expect(screen.getByTestId('drawer-attention-badge')).toHaveClass('bg-info')
  })

  it('shows Done after another session finishes and navigates to it', () => {
    vi.useFakeTimers()
    const { capturedPathname } = renderHeader()

    act(() => {
      publishOtherSession()
      useSessionStatus.getState().setStatus('ses_other', { type: 'busy' })
    })
    act(() => {
      useSessionStatus.getState().clearStatus('ses_other')
    })

    expect(screen.getByText(/Done/)).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('drawer-session-notice'))

    expect(capturedPathname.current).toBe('/repos/1/sessions/ses_other')
  })

  it('uses a back chevron in a child session and links to the main session', async () => {
    const onBackToParent = vi.fn()
    renderHeader({ parentID: 'ses_parent', onBackToParent })

    fireEvent.click(screen.getByRole('button', { name: 'Back to parent session' }))
    expect(onBackToParent).toHaveBeenCalledTimes(1)

    const mainLink = await screen.findByRole('link', { name: 'Back to main session' })
    expect(mainLink).toHaveAttribute('href', '/repos/1/sessions/ses_root')

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Open sessions' })).not.toBeInTheDocument()
    })
  })

  it('replaces the desktop header on the phone session page', async () => {
    installWindowSize(500)
    renderSessionPage({ route: '/repos/1/sessions/session-1' })

    expect(await screen.findByRole('button', { name: 'Session details: Test session' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Parent session' })).not.toBeInTheDocument()

    const headerRegion = screen.getByTestId('session-header-region')
    const safeCap = within(headerRegion).getByTestId('session-header-safe-cap')
    expect(safeCap).toHaveClass('h-[var(--safe-area-top)]')
    expect(safeCap).toHaveClass('bg-background')

    const scroll = screen.getByTestId('session-message-scroll')
    expect(scroll).toHaveClass('pt-[calc(var(--safe-area-top)_+_3.25rem)]')
    expect(scroll).toHaveClass('[mask-image:linear-gradient(to_bottom,transparent_var(--safe-area-top),black_calc(var(--safe-area-top)_+_16px),black)]')
  })
})
