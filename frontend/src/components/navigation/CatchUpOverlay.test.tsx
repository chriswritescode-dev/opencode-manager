import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { PermissionRequest, SessionMessageAssistant, SessionMessageInfo } from '@opencode-manager/shared/opencode'
import type { ScheduleRun } from '@opencode-manager/shared/types'
import type { UnreadScheduleRun } from '@/api/schedules'
import { installWindowSize } from '@/test/browserFakes'
import { connectTestEventStream, renderWithProviders } from '@/test/render'
import { LocationCatcher } from '@/test/test-components'
import type { AppRoutesSeed } from '@/test/fixtures/appRoutes'
import { appRoutes } from '@/test/fixtures/appRoutes'
import { permissionAsked } from '@/test/fixtures/events'
import { makeRepo, makeScheduleRun, makeScheduleRunWithContext, makeSession, makeUserMessage } from '@/test/fixtures/api'
import { attentionKey, useSessionAttentionStore } from '@/stores/sessionAttentionStore'
import { CatchUpOverlay } from './CatchUpOverlay'
import { InboxCatchUpRow } from './InboxCatchUpRow'

const repo = makeRepo({ id: 1, name: 'Alpha', fullPath: '/repos/a', localPath: 'repos/a' })

const session = makeSession({
  id: 's-1',
  title: 'Alpha newest session',
  location: { directory: '/repos/a' },
  time: { created: 1000, updated: 5000 },
})

const permission: PermissionRequest = {
  id: 'perm-1',
  sessionID: 's-1',
  action: 'shell',
  resources: ['npm test'],
  metadata: {},
}

const unreadRun: UnreadScheduleRun = {
  ...makeScheduleRunWithContext({ id: 11, jobName: 'Nightly audit' }),
  preview: 'All checks passed',
}

const secondUnreadRun: UnreadScheduleRun = {
  ...makeScheduleRunWithContext({ id: 12, jobName: 'Weekly build' }),
  preview: 'Build succeeded',
}

interface RenderOptions {
  seed?: AppRoutesSeed
  withOverlay?: boolean
  withInbox?: boolean
  route?: string
  runDetail?: Partial<ScheduleRun>
  sessionMessages?: SessionMessageInfo[]
  sessionMessagesStatus?: number
  allRunsViewedStatus?: number
}

function renderCatchUp({
  seed = {},
  withOverlay = true,
  withInbox = false,
  route = '/?mobileTab=catchup',
  runDetail,
  sessionMessages = [],
  sessionMessagesStatus,
  allRunsViewedStatus,
}: RenderOptions = {}) {
  installWindowSize(375)
  const capturedSearch = { current: '' }
  const capturedPathname = { current: '' }
  const capturedNavigationType = { current: '' }
  const user = userEvent.setup()
  const unreadSchedules = seed.unreadSchedules
  const viewedRunIds = new Set<number>()
  let allRunsViewed = false

  const sessionMessagesResponse = () =>
    sessionMessagesStatus !== undefined
      ? { status: sessionMessagesStatus, json: { error: 'Failed to load messages' } }
      : { json: { data: sessionMessages, cursor: {} } }

  const result = renderWithProviders(
    <>
      <LocationCatcher
        capturedSearch={capturedSearch}
        capturedPathname={capturedPathname}
        capturedNavigationType={capturedNavigationType}
      />
      {withOverlay && <CatchUpOverlay />}
      {(!withOverlay || withInbox) && <InboxCatchUpRow />}
    </>,
    {
      route,
      events: true,
      tts: true,
      fetchRoutes: [
        {
          method: 'POST',
          path: '/api/opencode/api/session/:sessionId/permission/:permissionId/reply',
          respond: () => ({ status: 204 }),
        },
        {
          method: 'POST',
          path: '/api/schedules/all/runs/:runId/viewed',
          respond: (_request, params) => {
            viewedRunIds.add(Number(params.runId))
            return { json: { updated: true } }
          },
        },
        {
          method: 'GET',
          path: '/api/schedules/all/runs/unread',
          respond: () => {
            if (!unreadSchedules) return { json: { runs: [], total: 0, failed: 0 } }
            if (allRunsViewed) return { json: { runs: [], total: 0, failed: 0 } }
            const runs = unreadSchedules.runs.filter((run) => !viewedRunIds.has(run.id))
            const removed = unreadSchedules.runs.length - runs.length
            return {
              json: {
                runs,
                total: Math.max(0, unreadSchedules.total - removed),
                failed: runs.filter((run) => run.status === 'failed').length,
              },
            }
          },
        },
        {
          method: 'POST',
          path: '/api/schedules/all/runs/viewed',
          respond: () => {
            if (allRunsViewedStatus !== undefined) {
              return { status: allRunsViewedStatus, json: { error: 'Failed to mark reports read' } }
            }
            allRunsViewed = true
            return { json: { updated: unreadSchedules?.runs.length ?? 0 } }
          },
        },
        {
          method: 'GET',
          path: '/api/repos/:repoId/schedules/:jobId/runs/:runId',
          respond: (_request, params) => ({
            json: {
              run: makeScheduleRun({
                id: Number(params.runId),
                repoId: Number(params.repoId),
                jobId: Number(params.jobId),
                ...runDetail,
              }),
            },
          }),
        },
        {
          method: 'GET',
          path: '/api/opencode/api/session/:sessionId/message',
          respond: sessionMessagesResponse,
        },
        {
          method: 'GET',
          path: '/api/opencode/servers/:serverId/api/session/:sessionId/message',
          respond: sessionMessagesResponse,
        },
        ...appRoutes({ repos: [repo], sessions: [session], ...seed }),
      ],
    },
  )

  return { ...result, user, capturedSearch, capturedPathname, capturedNavigationType }
}

function dragCard(card: Element, deltaX: number) {
  fireEvent.pointerDown(card, { clientX: 50, clientY: 100, pointerId: 1, button: 0 })
  fireEvent.pointerMove(card, { clientX: 50 + deltaX, clientY: 102, pointerId: 1 })
  fireEvent.pointerUp(card, { clientX: 50 + deltaX, clientY: 102, pointerId: 1 })
}

function sessionCard(title: string): Element {
  const card = screen.getByText(title).closest('[data-catchup-card="session"]')
  if (!card) throw new Error(`No catch up card for ${title}`)
  return card
}

function seedUnreadSession(activityAt = 5000) {
  useSessionAttentionStore.setState({
    version: 1,
    baselines: { [LOCAL_OPENCODE_SERVER_ID]: 1000 },
    records: {},
    live: {
      serverId: LOCAL_OPENCODE_SERVER_ID,
      unreadCount: 1,
      needsInputCount: 0,
      sessions: {
        's-1': {
          title: 'Alpha newest session',
          path: '/repos/1/sessions/s-1',
          activityAt,
        },
      },
    },
  })
}

const assistantReply = (id: string, text: string): SessionMessageAssistant => ({
  id,
  type: 'assistant',
  agent: 'build',
  model: { providerID: 'anthropic', id: 'claude-sonnet-4-5' },
  content: [{ type: 'text', id: `${id}-text`, text }],
  time: { created: 2000, completed: 3000 },
})

const previewMessages: SessionMessageInfo[] = [
  makeUserMessage({ id: 'msg_1', text: 'Which files changed?', time: { created: 1000 } }),
  assistantReply('msg_2', 'Two files changed under the drawer.'),
]

function seedUnreadSessions() {
  useSessionAttentionStore.setState({
    version: 1,
    baselines: { [LOCAL_OPENCODE_SERVER_ID]: 1000 },
    records: {},
    live: {
      serverId: LOCAL_OPENCODE_SERVER_ID,
      unreadCount: 2,
      needsInputCount: 0,
      sessions: {
        's-1': {
          title: 'Alpha newest session',
          path: '/repos/1/sessions/s-1',
          activityAt: 5000,
        },
        's-2': {
          title: 'Second unread session',
          path: '/repos/1/sessions/s-2',
          activityAt: 4000,
        },
      },
    },
  })
}

function seedUnreadSessionWithDetails() {
  useSessionAttentionStore.setState({
    version: 1,
    baselines: { [LOCAL_OPENCODE_SERVER_ID]: 1000 },
    records: {},
    live: {
      serverId: LOCAL_OPENCODE_SERVER_ID,
      unreadCount: 1,
      needsInputCount: 0,
      sessions: {
        's-1': {
          title: 'Alpha newest session',
          path: '/repos/1/sessions/s-1',
          activityAt: 5000,
          projectName: 'Alpha',
          directory: '/repos/a',
        },
      },
    },
  })
}

function seedRemoteUnreadSession(serverId: string) {
  useSessionAttentionStore.setState({
    version: 1,
    baselines: { [serverId]: 1000 },
    records: {},
    live: {
      serverId,
      unreadCount: 1,
      needsInputCount: 0,
      sessions: {
        's-1': {
          title: 'Alpha newest session',
          path: `/servers/${serverId}/sessions/s-1`,
          activityAt: 5000,
          projectName: 'Alpha',
          directory: '/repos/a',
        },
      },
    },
  })
}

describe('CatchUpOverlay', () => {
  it('allows the current permission once from the top card', async () => {
    const { eventStream, fetchFake, user } = renderCatchUp()

    await connectTestEventStream(eventStream)
    act(() => eventStream?.message(permissionAsked(permission, { directory: '/repos/a' })))

    expect(await screen.findByText('Allow run command?')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Allow Once' }))

    await waitFor(() => {
      expect(
        fetchFake.lastRequest('POST', '/api/opencode/api/session/s-1/permission/perm-1/reply')?.body,
      ).toEqual({ decision: 'once' })
    })
  })

  it('opens the permission session without queueing a history traversal', async () => {
    const goSpy = vi.spyOn(window.history, 'go')
    const { eventStream, user, capturedPathname, capturedSearch } = renderCatchUp()

    await connectTestEventStream(eventStream)
    act(() => eventStream?.message(permissionAsked(permission, { directory: '/repos/a' })))
    expect(await screen.findByText('Allow run command?')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Open session' }))

    await waitFor(() => expect(capturedPathname.current).toBe('/repos/1/sessions/s-1'))
    expect(capturedSearch.current).toBe('')
    expect(goSpy).not.toHaveBeenCalled()
    goSpy.mockRestore()
  })

  it('marks a session read on a right swipe and restores unread with Undo', async () => {
    seedUnreadSession()
    const { user } = renderCatchUp()

    expect(await screen.findByText('Alpha newest session')).toBeInTheDocument()
    dragCard(sessionCard('Alpha newest session'), 120)

    await waitFor(() => expect(screen.queryByText('Alpha newest session')).not.toBeInTheDocument())
    const key = `${LOCAL_OPENCODE_SERVER_ID}:s-1`
    expect(useSessionAttentionStore.getState().records[key]?.lastViewedAt).toBeGreaterThan(5000)

    await user.click(screen.getByRole('button', { name: 'Undo' }))

    expect(await screen.findByText('Alpha newest session')).toBeInTheDocument()
    expect(useSessionAttentionStore.getState().records[key]?.manualUnread).toBe(true)
  })

  it('keeps a session unread on a left swipe and restores it with Undo', async () => {
    seedUnreadSession()
    const { user } = renderCatchUp()

    dragCard(sessionCard('Alpha newest session'), -120)

    await waitFor(() => expect(screen.queryByText('Alpha newest session')).not.toBeInTheDocument())
    expect(useSessionAttentionStore.getState().records[`${LOCAL_OPENCODE_SERVER_ID}:s-1`]).toBeUndefined()

    await user.click(screen.getByRole('button', { name: 'Undo' }))

    expect(await screen.findByText('Alpha newest session')).toBeInTheDocument()
  })

  it('ignores a click that follows a horizontal drag', async () => {
    seedUnreadSession()
    const { capturedPathname, capturedSearch } = renderCatchUp()

    expect(await screen.findByText('Alpha newest session')).toBeInTheDocument()
    const before = { path: capturedPathname.current, search: capturedSearch.current }
    dragCard(sessionCard('Alpha newest session'), 50)

    fireEvent.click(screen.getByRole('button', { name: /Alpha newest session/ }))

    expect(capturedPathname.current).toBe(before.path)
    expect(capturedSearch.current).toBe(before.search)
  })

  it('opens an unread session with one replace navigation', async () => {
    const goSpy = vi.spyOn(window.history, 'go')
    seedUnreadSession()
    const { user, capturedPathname, capturedSearch, capturedNavigationType } = renderCatchUp()

    await user.click(await screen.findByRole('button', { name: /Alpha newest session/ }))

    await waitFor(() => expect(capturedPathname.current).toBe('/repos/1/sessions/s-1'))
    expect(capturedSearch.current).toBe('')
    expect(capturedNavigationType.current).toBe('REPLACE')
    expect(goSpy).not.toHaveBeenCalled()
    goSpy.mockRestore()
  })

  it('renders the session preview and project name without marking the session read', async () => {
    seedUnreadSessionWithDetails()
    renderCatchUp({ sessionMessages: previewMessages })

    expect(await screen.findByText('Which files changed?')).toBeInTheDocument()
    expect(await screen.findByText('Two files changed under the drawer.')).toBeInTheDocument()
    expect(screen.getByText(/Alpha ·/)).toBeInTheDocument()
    expect(useSessionAttentionStore.getState().records[`${LOCAL_OPENCODE_SERVER_ID}:s-1`]).toBeUndefined()
  })

  it('marks the session read from the previewed card', async () => {
    seedUnreadSession()
    const { user } = renderCatchUp({ sessionMessages: previewMessages })

    expect(await screen.findByText('Which files changed?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Mark read' }))

    await waitFor(() => expect(screen.queryByText('Which files changed?')).not.toBeInTheDocument())
    const key = `${LOCAL_OPENCODE_SERVER_ID}:s-1`
    expect(useSessionAttentionStore.getState().records[key]?.lastViewedAt).toBeGreaterThan(5000)
  })

  it('keeps the session unread from the previewed card', async () => {
    seedUnreadSession()
    const { user } = renderCatchUp({ sessionMessages: previewMessages })

    expect(await screen.findByText('Which files changed?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Keep unread' }))

    await waitFor(() => expect(screen.queryByText('Which files changed?')).not.toBeInTheDocument())
    expect(useSessionAttentionStore.getState().records[`${LOCAL_OPENCODE_SERVER_ID}:s-1`]).toBeUndefined()
  })

  it('shows a fallback when the session preview fails to load', async () => {
    seedUnreadSession()
    renderCatchUp({ sessionMessagesStatus: 500 })

    expect(await screen.findByText('Failed to load session preview.')).toBeInTheDocument()
    expect(useSessionAttentionStore.getState().records[`${LOCAL_OPENCODE_SERVER_ID}:s-1`]).toBeUndefined()
  })

  it('fetches the session preview from the linked server', async () => {
    const remoteServerId = 'srv_remote'
    seedRemoteUnreadSession(remoteServerId)
    const { fetchFake } = renderCatchUp({ sessionMessages: previewMessages })

    expect(await screen.findByText('Which files changed?')).toBeInTheDocument()
    expect(
      fetchFake.findRequests('GET', `/api/opencode/servers/${remoteServerId}/api/session/s-1/message`),
    ).not.toHaveLength(0)
  })

  it('shows one card at a time with the waiting count when more are queued', async () => {
    useSessionAttentionStore.setState({
      version: 1,
      baselines: { [LOCAL_OPENCODE_SERVER_ID]: 1000 },
      records: {},
      live: {
        serverId: LOCAL_OPENCODE_SERVER_ID,
        unreadCount: 2,
        needsInputCount: 0,
        sessions: {
          's-1': {
            title: 'Alpha newest session',
            path: '/repos/1/sessions/s-1',
            activityAt: 5000,
          },
          's-2': {
            title: 'Second unread session',
            path: '/repos/1/sessions/s-2',
            activityAt: 4000,
          },
        },
      },
    })
    renderCatchUp()

    expect(await screen.findByText('Alpha newest session')).toBeInTheDocument()
    expect(screen.queryByText('Second unread session')).not.toBeInTheDocument()
    expect(screen.getByText('1 more waiting')).toBeInTheDocument()
  })

  it('shows the unread report as the top card and opens its run', async () => {
    const { user, capturedPathname, capturedSearch } = renderCatchUp({
      seed: { unreadSchedules: { runs: [unreadRun], total: 1, failed: 0 } },
    })

    expect(await screen.findByText('Nightly audit')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Nightly audit/ }))

    await waitFor(() => expect(capturedPathname.current).toBe('/schedules'))
    expect(capturedSearch.current).toBe('?scheduleTab=runs&runId=11')
  })

  it('opens a report from the drawer catch up row with one replace navigation', async () => {
    const goSpy = vi.spyOn(window.history, 'go')
    const { user, capturedPathname, capturedSearch, capturedNavigationType } = renderCatchUp({
      route: '/?mobileTab=drawer',
      withInbox: true,
      seed: { unreadSchedules: { runs: [unreadRun], total: 1, failed: 0 } },
    })

    await user.click(await screen.findByRole('button', { name: /Catch Up/ }))
    expect(await screen.findByText('Nightly audit')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Open' }))

    await waitFor(() => expect(capturedPathname.current).toBe('/schedules'))
    expect(capturedSearch.current).toBe('?scheduleTab=runs&runId=11')
    expect(capturedNavigationType.current).toBe('REPLACE')
    expect(goSpy).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByText('Nightly audit')).not.toBeInTheDocument())
    goSpy.mockRestore()
  })

  it('marks a report viewed on a right swipe', async () => {
    const { fetchFake } = renderCatchUp({
      seed: { unreadSchedules: { runs: [unreadRun], total: 1, failed: 0 } },
    })

    expect(await screen.findByText('Nightly audit')).toBeInTheDocument()

    const card = screen.getByText('Nightly audit').closest('[data-catchup-card="report"]')
    if (!card) throw new Error('No report card')
    dragCard(card, 120)

    await waitFor(() => {
      expect(fetchFake.lastRequest('POST', '/api/schedules/all/runs/11/viewed')).toBeDefined()
    })
  })

  it('renders the full markdown response preview without marking the run viewed', async () => {
    const { fetchFake } = renderCatchUp({
      seed: { unreadSchedules: { runs: [unreadRun], total: 1, failed: 0 } },
      runDetail: { responseText: '## Summary\n\nAll checks passed.' },
    })

    expect(await screen.findByText('All checks passed.')).toBeInTheDocument()
    expect(fetchFake.findRequests('POST', '/api/schedules/all/runs/11/viewed')).toHaveLength(0)
  })

  it('does not mark a report viewed when dragging inside the scrollable preview', async () => {
    const { fetchFake } = renderCatchUp({
      seed: { unreadSchedules: { runs: [unreadRun], total: 1, failed: 0 } },
      runDetail: { responseText: '## Summary\n\nAll checks passed.' },
    })

    const preview = await screen.findByText('All checks passed.')
    dragCard(preview, 120)

    expect(await screen.findByText('Nightly audit')).toBeInTheDocument()
    expect(fetchFake.findRequests('POST', '/api/schedules/all/runs/11/viewed')).toHaveLength(0)
  })

  it('renders the error text for a failed run', async () => {
    renderCatchUp({
      seed: {
        unreadSchedules: { runs: [{ ...unreadRun, status: 'failed' }], total: 1, failed: 1 },
      },
      runDetail: { status: 'failed', errorText: 'Agent exited with code 1' },
    })

    expect(await screen.findByText('Agent exited with code 1')).toBeInTheDocument()
  })

  it('opens the report run from the Open button', async () => {
    const { user, capturedPathname, capturedSearch } = renderCatchUp({
      seed: { unreadSchedules: { runs: [unreadRun], total: 1, failed: 0 } },
      runDetail: { responseText: 'All checks passed.' },
    })

    expect(await screen.findByText('Nightly audit')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Open' }))

    await waitFor(() => expect(capturedPathname.current).toBe('/schedules'))
    expect(capturedSearch.current).toBe('?scheduleTab=runs&runId=11')
  })

  it('marks all unread sessions and reports read in bulk, keeps permissions, and undoes bulk session reads', async () => {
    seedUnreadSessions()
    const { eventStream, fetchFake, user } = renderCatchUp({
      seed: { unreadSchedules: { runs: [unreadRun], total: 1, failed: 0 } },
    })

    await connectTestEventStream(eventStream)
    act(() => eventStream?.message(permissionAsked(permission, { directory: '/repos/a' })))
    expect(await screen.findByText('Allow run command?')).toBeInTheDocument()
    expect(await screen.findByText('3 more waiting')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Mark all read' }))

    await waitFor(() => {
      expect(fetchFake.lastRequest('POST', '/api/schedules/all/runs/viewed')).toBeDefined()
    })
    const serverId = LOCAL_OPENCODE_SERVER_ID
    await waitFor(() => {
      expect(useSessionAttentionStore.getState().records[attentionKey(serverId, 's-1')]?.lastViewedAt).toBeGreaterThan(5000)
      expect(useSessionAttentionStore.getState().records[attentionKey(serverId, 's-2')]?.lastViewedAt).toBeGreaterThan(4000)
    })
    expect(screen.getByText('Allow run command?')).toBeInTheDocument()
    expect(await screen.findByText('Everything waiting on you, one card at a time.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Undo' }))

    expect(useSessionAttentionStore.getState().records[attentionKey(serverId, 's-1')]).toBeUndefined()
    expect(useSessionAttentionStore.getState().records[attentionKey(serverId, 's-2')]).toBeUndefined()
    expect(await screen.findByText('2 more waiting')).toBeInTheDocument()
  })

  it('preserves sessions skipped with Keep unread when marking all read', async () => {
    seedUnreadSessions()
    const { user } = renderCatchUp()

    expect(await screen.findByText('Alpha newest session')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Keep unread' }))

    expect(await screen.findByText('Second unread session')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Mark all read' }))

    await waitFor(() => {
      expect(
        useSessionAttentionStore.getState().records[attentionKey(LOCAL_OPENCODE_SERVER_ID, 's-2')]?.lastViewedAt,
      ).toBeGreaterThan(4000)
    })
    expect(useSessionAttentionStore.getState().records[attentionKey(LOCAL_OPENCODE_SERVER_ID, 's-1')]).toBeUndefined()
  })

  it('selects specific unread items in select mode, keeps unselected unread, and undoes discarded sessions', async () => {
    seedUnreadSessions()
    const { fetchFake, user } = renderCatchUp({
      seed: { unreadSchedules: { runs: [unreadRun, secondUnreadRun], total: 2, failed: 0 } },
    })

    expect(await screen.findByText('Nightly audit')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Select' }))

    expect(screen.getByRole('checkbox', { name: /Alpha newest session/ })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /Second unread session/ })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /Nightly audit/ })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /Weekly build/ })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Select all' }))
    expect(screen.getByRole('button', { name: 'Deselect all' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark 4 read' })).toBeEnabled()

    await user.click(screen.getByRole('button', { name: 'Deselect all' }))
    expect(screen.getByRole('button', { name: 'Mark 0 read' })).toBeDisabled()

    await user.click(screen.getByRole('checkbox', { name: /Alpha newest session/ }))
    await user.click(screen.getByRole('checkbox', { name: /Nightly audit/ }))
    await user.click(screen.getByRole('button', { name: 'Mark 2 read' }))

    await waitFor(() => {
      expect(fetchFake.lastRequest('POST', '/api/schedules/all/runs/11/viewed')).toBeDefined()
    })
    expect(fetchFake.findRequests('POST', '/api/schedules/all/runs/viewed')).toHaveLength(0)
    expect(fetchFake.findRequests('POST', '/api/schedules/all/runs/12/viewed')).toHaveLength(0)
    const serverId = LOCAL_OPENCODE_SERVER_ID
    await waitFor(() => {
      expect(useSessionAttentionStore.getState().records[attentionKey(serverId, 's-1')]?.lastViewedAt).toBeGreaterThan(5000)
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
      expect(screen.getByText('Weekly build')).toBeInTheDocument()
    })
    expect(useSessionAttentionStore.getState().records[attentionKey(serverId, 's-2')]).toBeUndefined()

    await user.click(screen.getByRole('button', { name: 'Undo' }))

    expect(useSessionAttentionStore.getState().records[attentionKey(serverId, 's-1')]).toBeUndefined()
    expect(await screen.findByText('2 more waiting')).toBeInTheDocument()
  })

  it('shows an error and keeps sessions unread when bulk report marking fails', async () => {
    seedUnreadSession()
    const { fetchFake, user } = renderCatchUp({
      seed: { unreadSchedules: { runs: [unreadRun], total: 1, failed: 0 } },
      allRunsViewedStatus: 500,
    })

    expect(await screen.findByText('Nightly audit')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Mark all read' }))

    expect(await screen.findByText('Failed to mark reports read. Please try again.')).toBeInTheDocument()
    expect(fetchFake.lastRequest('POST', '/api/schedules/all/runs/viewed')).toBeDefined()
    expect(useSessionAttentionStore.getState().records[attentionKey(LOCAL_OPENCODE_SERVER_ID, 's-1')]).toBeUndefined()
  })

  it('marks each selected report by ID when all loaded reports are selected in select mode', async () => {
    const { fetchFake, user } = renderCatchUp({
      seed: { unreadSchedules: { runs: [unreadRun, secondUnreadRun], total: 2, failed: 0 } },
    })

    expect(await screen.findByText('Nightly audit')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Select' }))
    await user.click(screen.getByRole('button', { name: 'Select all' }))
    await user.click(screen.getByRole('button', { name: 'Mark 2 read' }))

    await waitFor(() => {
      expect(fetchFake.lastRequest('POST', '/api/schedules/all/runs/11/viewed')).toBeDefined()
      expect(fetchFake.lastRequest('POST', '/api/schedules/all/runs/12/viewed')).toBeDefined()
    })
    expect(fetchFake.findRequests('POST', '/api/schedules/all/runs/viewed')).toHaveLength(0)
  })
})

describe('InboxCatchUpRow', () => {
  it('hides at zero and opens catch up when something is waiting', async () => {
    const { user, capturedSearch } = renderCatchUp({ withOverlay: false })

    expect(screen.queryByRole('button', { name: /Catch Up/ })).not.toBeInTheDocument()

    act(() =>
      useSessionAttentionStore.setState({
        live: { serverId: LOCAL_OPENCODE_SERVER_ID, unreadCount: 2, needsInputCount: 0, sessions: {} },
      }),
    )

    const row = await screen.findByRole('button', { name: /Catch Up/ })
    expect(row).toHaveTextContent('2 waiting')

    await user.click(row)
    await waitFor(() => expect(capturedSearch.current).toBe('?mobileTab=catchup'))

    act(() =>
      useSessionAttentionStore.setState({
        live: { serverId: LOCAL_OPENCODE_SERVER_ID, unreadCount: 0, needsInputCount: 0, sessions: {} },
      }),
    )

    await waitFor(() => expect(screen.queryByRole('button', { name: /Catch Up/ })).not.toBeInTheDocument())
  })
})
