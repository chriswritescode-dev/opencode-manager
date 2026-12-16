import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { OpenCodeServer, OpenCodeServerStatus } from '@opencode-manager/shared/schemas'
import type { SessionInfo } from '@opencode-manager/shared/opencode'
import type { JsonObject } from '@opencode-manager/shared/utils'
import type { FetchRoute } from '@/test/fetchFake'
import { installPointerCapture } from '@/test/browserFakes'
import { connectTestEventStream, renderWithProviders } from '@/test/render'
import { appRoutes } from '@/test/fixtures/appRoutes'
import { permissionAsked, sessionStatusUpdated } from '@/test/fixtures/events'
import { makeOpenCodeServer, makeRepo, makeSession } from '@/test/fixtures/api'
import { useSidebarServerStore } from '@/stores/sidebarServerStore'
import { MobileSessionDrawer } from './MobileSessionDrawer'
import { LOCAL_SERVER_LABEL } from './LinkedServersNav'
import { SERVER_SWITCH_FAILED_NOTICE } from './serverSwitch'

const repo = makeRepo({ id: 1, name: 'Alpha', fullPath: '/repos/a', localPath: 'repos/a' })

const localSessions: SessionInfo[] = [
  makeSession({
    id: 's-alpha',
    title: 'Alpha newest session',
    location: { directory: '/repos/a' },
    time: { created: 1, updated: 3000 },
  }),
  makeSession({
    id: 's-beta',
    title: 'Beta older session',
    location: { directory: '/repos/a' },
    time: { created: 1, updated: 2000 },
  }),
]

function status(serverId: string, connected: boolean, error: string | null = null): OpenCodeServerStatus {
  return { serverId, connected, version: null, error }
}

interface RenderOptions {
  servers?: OpenCodeServer[]
  statuses?: OpenCodeServerStatus[]
  routes?: FetchRoute[]
  sessions?: SessionInfo[]
  serverId?: string
}

function renderDrawer({
  servers = [],
  statuses = [],
  routes = [],
  sessions = localSessions,
  serverId = LOCAL_OPENCODE_SERVER_ID,
}: RenderOptions = {}) {
  installPointerCapture()
  useSidebarServerStore.setState({ serverId })
  const user = userEvent.setup()
  const result = renderWithProviders(
    <MobileSessionDrawer isOpen progress={1} onClose={() => undefined} />,
    {
      route: '/',
      events: true,
      theme: false,
      toaster: false,
      fetchRoutes: [
        ...routes,
        ...appRoutes({ repos: [repo], servers, statuses, sessions }),
      ],
    },
  )

  return { ...result, user }
}

async function dispatchEvents(
  eventStream: Parameters<typeof connectTestEventStream>[0],
  events: JsonObject[],
) {
  await connectTestEventStream(eventStream)
  act(() => {
    for (const event of events) eventStream?.message(event)
  })
  await act(async () => {
    await Promise.resolve()
  })
}

function serverTrigger(): HTMLElement {
  return screen.getByRole('button', { name: `Switch server, current: ${LOCAL_SERVER_LABEL}` })
}

describe('DrawerServerSwitcher', () => {
  it('shows a plain label when only the local server exists', async () => {
    renderDrawer()

    expect(await screen.findByText(LOCAL_SERVER_LABEL)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Switch server/ })).not.toBeInTheDocument()
  })

  it('lists the local server first and linked servers alphabetically with status labels', async () => {
    const alpha = makeOpenCodeServer({ id: 'srv_alpha', name: 'Alpha' })
    const zulu = makeOpenCodeServer({ id: 'srv_zulu', name: 'Zulu' })
    const { user } = renderDrawer({
      servers: [zulu, alpha],
      statuses: [status('srv_alpha', true), status('srv_zulu', false, '401 Unauthorized')],
    })

    await user.click(await screen.findByRole('button', { name: `Switch server, current: ${LOCAL_SERVER_LABEL}` }))

    const items = await screen.findAllByRole('menuitem')
    expect(items[0].textContent).toContain(LOCAL_SERVER_LABEL)
    expect(items[1].textContent).toContain('Alpha')
    expect(items[2].textContent).toContain('Zulu')
    expect(within(items[0]).getByText('Connected')).toBeInTheDocument()
    expect(within(items[1]).getByText('Connected')).toBeInTheDocument()
    expect(within(items[2]).getByText('Sign-in failed')).toBeInTheDocument()
  })

  it('reverts the selection and shows the notice when the new list fails', async () => {
    const remote = makeOpenCodeServer({ id: 'srv_remote', name: 'Remote' })
    const failureRoute: FetchRoute = {
      method: 'GET',
      path: '/api/opencode/servers/:serverId/api/session',
      respond: () => ({ status: 500, json: { error: 'failed' } }),
    }
    const { user } = renderDrawer({
      servers: [remote],
      statuses: [status('srv_remote', true)],
      routes: [failureRoute],
    })

    await screen.findByText('Alpha newest session')
    await user.click(serverTrigger())
    await user.click(await screen.findByRole('menuitem', { name: /Remote/ }))

    expect(await screen.findByText(SERVER_SWITCH_FAILED_NOTICE)).toBeInTheDocument()
    await waitFor(() => expect(useSidebarServerStore.getState().serverId).toBe(LOCAL_OPENCODE_SERVER_ID))
  })

  it('shows an attention dot on the trigger when another linked server needs input', async () => {
    const kitchen = makeOpenCodeServer({ id: 'srv_kitchen', name: 'Kitchen' })
    const office = makeOpenCodeServer({ id: 'srv_office', name: 'Office' })
    const { eventStream } = renderDrawer({
      servers: [kitchen, office],
      statuses: [status('srv_kitchen', true), status('srv_office', true)],
    })

    await dispatchEvents(eventStream, [
      permissionAsked(
        { id: 'perm-1', sessionID: 'ses_office', action: 'shell', resources: ['ls'], metadata: {} },
        { directory: '/srv/office', serverId: 'srv_office' },
      ),
    ])

    expect(await screen.findByRole('img', { name: 'Office needs input' })).toBeInTheDocument()
  })

  it('shows an attention dot on the trigger when another linked server is running', async () => {
    const kitchen = makeOpenCodeServer({ id: 'srv_kitchen', name: 'Kitchen' })
    const { eventStream } = renderDrawer({
      servers: [kitchen],
      statuses: [status('srv_kitchen', true)],
    })

    await dispatchEvents(eventStream, [
      sessionStatusUpdated(
        'ses_kitchen',
        { type: 'busy' },
        { directory: '/srv/kitchen', serverId: 'srv_kitchen' },
      ),
    ])

    expect(await screen.findByRole('img', { name: 'Kitchen is running' })).toBeInTheDocument()
  })

  it('shows local attention on the trigger while a linked server is selected', async () => {
    const kitchen = makeOpenCodeServer({ id: 'srv_kitchen', name: 'Kitchen' })
    const { eventStream } = renderDrawer({
      servers: [kitchen],
      statuses: [status('srv_kitchen', true)],
      serverId: 'srv_kitchen',
    })

    await dispatchEvents(eventStream, [
      permissionAsked(
        { id: 'perm-local', sessionID: 'ses_local', action: 'shell', resources: ['ls'], metadata: {} },
        { directory: '/repo' },
      ),
    ])

    expect(await screen.findByRole('img', { name: 'OC Manager needs input' })).toBeInTheDocument()
  })

  it('shows the selected server activity indicator without an attention dot for the selected server', async () => {
    const kitchen = makeOpenCodeServer({ id: 'srv_kitchen', name: 'Kitchen' })
    const { eventStream } = renderDrawer({
      servers: [kitchen],
      statuses: [status('srv_kitchen', true)],
      serverId: 'srv_kitchen',
    })

    await dispatchEvents(eventStream, [
      permissionAsked(
        { id: 'perm-kitchen', sessionID: 'ses_kitchen', action: 'shell', resources: ['ls'], metadata: {} },
        { directory: '/srv/kitchen', serverId: 'srv_kitchen' },
      ),
    ])

    expect(await screen.findByRole('img', { name: 'Session needs input' })).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Kitchen needs input' })).not.toBeInTheDocument()
  })

  it('shows the selected server running indicator on the trigger', async () => {
    const kitchen = makeOpenCodeServer({ id: 'srv_kitchen', name: 'Kitchen' })
    const { eventStream } = renderDrawer({
      servers: [kitchen],
      statuses: [status('srv_kitchen', true)],
      serverId: 'srv_kitchen',
    })

    await dispatchEvents(eventStream, [
      sessionStatusUpdated(
        'ses_kitchen',
        { type: 'busy' },
        { directory: '/srv/kitchen', serverId: 'srv_kitchen' },
      ),
    ])

    expect(await screen.findByRole('img', { name: 'Sessions running' })).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Kitchen is running' })).not.toBeInTheDocument()
  })

  it('shows per-server activity indicators inside the opened server menu', async () => {
    const kitchen = makeOpenCodeServer({ id: 'srv_kitchen', name: 'Kitchen' })
    const office = makeOpenCodeServer({ id: 'srv_office', name: 'Office' })
    const { user, eventStream } = renderDrawer({
      servers: [kitchen, office],
      statuses: [status('srv_kitchen', true), status('srv_office', true)],
    })

    await dispatchEvents(eventStream, [
      sessionStatusUpdated('ses_local', { type: 'busy' }, { directory: '/repo' }),
      permissionAsked(
        { id: 'perm-kitchen', sessionID: 'ses_kitchen', action: 'shell', resources: ['ls'], metadata: {} },
        { directory: '/srv/kitchen', serverId: 'srv_kitchen' },
      ),
    ])

    await user.click(serverTrigger())

    const localItem = await screen.findByRole('menuitem', { name: new RegExp(LOCAL_SERVER_LABEL) })
    const kitchenItem = screen.getByRole('menuitem', { name: /Kitchen/ })
    const officeItem = screen.getByRole('menuitem', { name: /Office/ })
    expect(within(localItem).getByRole('img', { name: 'Sessions running' })).toBeInTheDocument()
    expect(within(kitchenItem).getByRole('img', { name: 'Session needs input' })).toBeInTheDocument()
    expect(within(officeItem).queryByRole('img', { name: 'Session needs input' })).not.toBeInTheDocument()
    expect(within(officeItem).queryByRole('img', { name: 'Sessions running' })).not.toBeInTheDocument()
  })

  it('falls back to the local server when the stored selection is not enabled', async () => {
    const kitchen = makeOpenCodeServer({ id: 'srv_kitchen', name: 'Kitchen' })
    const { user, eventStream } = renderDrawer({
      servers: [kitchen],
      statuses: [status('srv_kitchen', true)],
      serverId: 'srv_disabled',
    })

    await dispatchEvents(eventStream, [
      sessionStatusUpdated('ses_local', { type: 'busy' }, { directory: '/repo' }),
      permissionAsked(
        { id: 'perm-kitchen', sessionID: 'ses_kitchen', action: 'shell', resources: ['ls'], metadata: {} },
        { directory: '/srv/kitchen', serverId: 'srv_kitchen' },
      ),
    ])

    expect(await screen.findByRole('button', { name: `Switch server, current: ${LOCAL_SERVER_LABEL}` })).toBeInTheDocument()
    expect(await screen.findByRole('img', { name: 'Sessions running' })).toBeInTheDocument()
    expect(await screen.findByRole('img', { name: 'Kitchen needs input' })).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'OC Manager is running' })).not.toBeInTheDocument()

    await user.click(serverTrigger())

    const localItem = await screen.findByRole('menuitem', { name: new RegExp(LOCAL_SERVER_LABEL) })
    const kitchenItem = screen.getByRole('menuitem', { name: /Kitchen/ })
    expect(localItem).toHaveAttribute('aria-current', 'true')
    expect(kitchenItem).not.toHaveAttribute('aria-current', 'true')
  })
})

describe('Drawer search', () => {
  it('filters immediately, hides the sections and restores them on cancel', async () => {
    const { user, fetchFake } = renderDrawer()

    await screen.findByText('Alpha newest session')
    await user.click(screen.getByRole('button', { name: 'Search sessions' }))

    const input = screen.getByRole('searchbox', { name: 'Search sessions' })
    fireEvent.change(input, { target: { value: 'Alpha' } })

    expect(
      fetchFake
        .findRequests('GET', '/api/opencode/api/session')
        .filter((request) => request.searchParams.get('search') === 'Alpha'),
    ).toHaveLength(0)
    expect(screen.queryByRole('region', { name: 'Recents' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Pinned' })).not.toBeInTheDocument()
    expect(await screen.findByText('Alpha newest session')).toBeInTheDocument()
    expect(screen.queryByText('Beta older session')).not.toBeInTheDocument()

    await waitFor(() => {
      const searched = fetchFake
        .findRequests('GET', '/api/opencode/api/session')
        .filter((request) => request.searchParams.get('search') === 'Alpha')
      expect(searched).toHaveLength(1)
    })

    await user.click(screen.getByRole('button', { name: 'Cancel search' }))

    expect(await screen.findByRole('region', { name: 'Recents' })).toBeInTheDocument()
    expect(await screen.findByText('Beta older session')).toBeInTheDocument()
  })
})
