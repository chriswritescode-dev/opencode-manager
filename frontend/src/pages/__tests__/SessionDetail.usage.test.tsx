import { beforeEach, describe, expect, it } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { installMatchMedia, installWindowSize } from '@/test/browserFakes'
import { makeSession } from '@/test/fixtures/api'
import { makeSessionUsage, makeSessionUsageBreakdown, makeUsageTokens } from '@/test/fixtures/usage'
import { renderSessionPage } from '@/test/sessionPage'
import type { FetchRoute } from '@/test/fetchFake'

const SESSION_ID = 'session-1'

const costlySession = makeSession({
  id: SESSION_ID,
  title: 'Costly chat',
  location: { directory: '/test/repo' },
  cost: 12.84,
})

function usageRoutes(): FetchRoute[] {
  return [
    {
      method: 'GET',
      path: '/api/opencode/api/session',
      respond: () => ({ json: { data: [], cursor: {} } }),
    },
    {
      method: 'GET',
      path: '/api/usage/sessions/:sessionId',
      respond: (_request, params) => ({
        json: makeSessionUsage({
          sessionId: params.sessionId,
          cost: 12.84,
          subagents: 3,
          tokens: makeUsageTokens({ total: 38_200_000 }),
        }),
      }),
    },
    {
      method: 'GET',
      path: '/api/usage/sessions/:sessionId/breakdown',
      respond: (_request, params) => ({
        json: makeSessionUsageBreakdown({ sessionId: params.sessionId }),
      }),
    },
  ]
}

function renderUsageSession(route: string) {
  return renderSessionPage({
    route,
    session: costlySession,
    extraRoutes: usageRoutes(),
  })
}

describe('SessionDetail session usage', () => {
  beforeEach(() => {
    installMatchMedia(false)
  })

  it('opens the session usage sheet from the phone details cost row', async () => {
    installWindowSize(500, 800)
    const user = userEvent.setup()
    const { fetchFake, capturedSearch } = renderUsageSession(`/repos/1/sessions/${SESSION_ID}`)

    await user.click(await screen.findByRole('button', { name: 'Session details: Costly chat' }))

    const details = await screen.findByRole('dialog', { name: 'Session details' })
    const tools = within(details).getByRole('group', { name: 'Workspace tools' })
    expect(within(tools).getByRole('button', { name: 'Session usage' })).toBeInTheDocument()

    await user.click(await screen.findByRole('button', { name: 'Session usage, cost $12.84' }))

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Session details' })).not.toBeInTheDocument(),
    )
    const usageDialog = await screen.findByRole('dialog', { name: 'Session usage' })
    expect(await within(usageDialog).findByText('$12.84')).toBeInTheDocument()
    await waitFor(() => expect(capturedSearch.current).toContain('dialog=usage'))
    await waitFor(() => {
      const requests = fetchFake.findRequests('GET', '/api/usage/sessions/:sessionId')
      expect(requests).toHaveLength(1)
      expect(requests[0]?.searchParams.get('serverId')).toBe('local')
    })
    expect(fetchFake.findRequests('GET', '/api/usage/sessions/:sessionId/breakdown')).toHaveLength(0)

    await user.click(within(usageDialog).getByRole('button', { name: 'Close' }))

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Session usage' })).not.toBeInTheDocument(),
    )
    await waitFor(() => expect(capturedSearch.current).not.toContain('dialog=usage'))
  })

  it('moves session usage between the docked panel and phone sheet as the viewport changes', async () => {
    installWindowSize(1200, 800)
    const { fetchFake, capturedSearch } = renderUsageSession(
      `/repos/1/sessions/${SESSION_ID}?panel=usage`,
    )

    const panel = await screen.findByRole('complementary', { name: 'Session usage' })
    expect(await within(panel).findByText('$12.84')).toBeInTheDocument()
    await waitFor(() => expect(capturedSearch.current).toContain('panel=usage'))
    await waitFor(() => {
      const requests = fetchFake.findRequests('GET', '/api/usage/sessions/:sessionId')
      expect(requests.length).toBeGreaterThan(0)
      expect(requests.every((request) => request.searchParams.get('serverId') === 'local')).toBe(true)
    })

    act(() => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 500 })
      window.dispatchEvent(new Event('resize'))
    })

    expect(await screen.findByRole('dialog', { name: 'Session usage' })).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole('complementary', { name: 'Session usage' })).not.toBeInTheDocument(),
    )
    await waitFor(() => {
      expect(capturedSearch.current).toContain('dialog=usage')
      expect(capturedSearch.current).not.toContain('panel=')
    })

    act(() => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1200 })
      window.dispatchEvent(new Event('resize'))
    })

    expect(await screen.findByRole('complementary', { name: 'Session usage' })).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Session usage' })).not.toBeInTheDocument(),
    )
    await waitFor(() => {
      expect(capturedSearch.current).toContain('panel=usage')
      expect(capturedSearch.current).not.toContain('dialog=')
    })
  })
})
