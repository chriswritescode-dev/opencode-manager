import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '@/test/render'
import type { FetchRoute } from '@/test/fetchFake'
import { SessionMoreMenu } from './SessionMoreMenu'
import type { SessionActions } from './sessionActions'

const fetchRoutes: FetchRoute[] = [
  { method: 'GET', path: '/api/opencode/api/provider', respond: () => ({ json: { data: [] } }) },
]

function makeActions(): SessionActions {
  return {
    rename: vi.fn(),
    autoRename: vi.fn(async () => undefined),
    compact: vi.fn(),
    fork: vi.fn(),
    exportMarkdown: vi.fn(),
    exportJson: vi.fn(async () => undefined),
    share: vi.fn(async () => undefined),
    openMedia: vi.fn(),
    openInfo: vi.fn(),
    lifecycle: {
      canPin: true,
      isPinned: false,
      togglePin: vi.fn(),
      isUnread: false,
      toggleUnread: vi.fn(),
      isMuted: false,
      toggleMuted: vi.fn(),
      isHidden: false,
      toggleHidden: vi.fn(),
      isArchived: false,
      toggleArchived: vi.fn(async () => undefined),
      copyId: vi.fn(async () => undefined),
      remove: vi.fn(async () => undefined),
    },
  }
}

function renderMenu(options: { isChild?: boolean } = {}) {
  const actions = makeActions()
  const onDeleted = vi.fn()
  const user = userEvent.setup()
  renderWithProviders(
    <SessionMoreMenu
      actions={actions}
      sessionID="ses_current"
      directory="/test/repo"
      isChild={options.isChild ?? false}
      onDeleted={onDeleted}
    />,
    { fetchRoutes },
  )
  return { actions, onDeleted, user }
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Session actions' }))
}

describe('SessionMoreMenu', () => {
  it('runs the matching action for every menu item', async () => {
    const { actions, user } = renderMenu()

    const cases: Array<[string, () => void]> = [
      ['Pin', actions.lifecycle.togglePin],
      ['Rename', actions.rename],
      ['Copy Session ID', actions.lifecycle.copyId],
      ['Mark unread', actions.lifecycle.toggleUnread],
      ['Mute', actions.lifecycle.toggleMuted],
      ['Compact', actions.compact],
      ['Fork', actions.fork],
      ['Export', actions.exportMarkdown],
      ['Media', actions.openMedia],
      ['Session Info', actions.openInfo],
      ['Archive', actions.lifecycle.toggleArchived],
    ]

    for (const [label, action] of cases) {
      await openMenu(user)
      await user.click(await screen.findByRole('menuitem', { name: label }))
      await waitFor(() => expect(action).toHaveBeenCalledTimes(1))
    }
  })

  it('deletes through a confirmation and reports the deletion', async () => {
    const { actions, onDeleted, user } = renderMenu()

    await openMenu(user)
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))

    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(actions.lifecycle.remove).toHaveBeenCalledTimes(1))
    expect(onDeleted).toHaveBeenCalledTimes(1)
  })

  it('hides the list-only items for a child session', async () => {
    const { user } = renderMenu({ isChild: true })

    await openMenu(user)

    expect(await screen.findByRole('menuitem', { name: 'Rename' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Pin' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Mark unread' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Mute' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Archive' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument()
  })
})
