import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { makeSession } from '@/test/fixtures/api'
import { renderSessionPage } from '@/test/sessionPage'
import { installWindowSize } from '@/test/browserFakes'
import { readWorkbenchState } from '@/lib/workbench/workbenchStorage'
import type { WorkbenchTab } from '@/lib/workbench/workbenchReducer'
import { WorkbenchProvider } from '@/components/workbench/WorkbenchContext'

function persistedTabs(): WorkbenchTab[] {
  return readWorkbenchState({ width: 1200, height: 800 }).tabs
}

function renderWorkbenchSession() {
  return renderSessionPage({
    session: makeSession({ id: 'session-1', title: 'Workbench Session', location: { directory: '/test/repo' } }),
    wrapper: WorkbenchProvider,
  })
}

async function chooseWorkbenchItem(name: string) {
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Open in workbench' }))
  await user.click(await screen.findByRole('menuitem', { name }))
}

describe('SessionDetail workbench launchers', () => {
  it('does not render the launcher without a workbench provider', async () => {
    renderSessionPage({
      session: makeSession({ id: 'session-1', title: 'Workbench Session', location: { directory: '/test/repo' } }),
    })

    await screen.findByRole('button', { name: 'Session details: Workbench Session' })
    expect(screen.queryByRole('button', { name: 'Open in workbench' })).not.toBeInTheDocument()
  })

  it('does not render the launcher on mobile layouts', async () => {
    installWindowSize(500, 800)
    renderWorkbenchSession()

    await screen.findByRole('button', { name: 'Session details: Workbench Session' })
    expect(screen.queryByRole('button', { name: 'Open in workbench' })).not.toBeInTheDocument()
  })

  it('opens the session as a chat tab', async () => {
    renderWorkbenchSession()

    await chooseWorkbenchItem('Chat')

    await waitFor(() => expect(persistedTabs()).toHaveLength(1))
    expect(persistedTabs()[0]).toMatchObject({
      title: 'Workbench Session',
      projectLabel: 'demo',
      serverId: LOCAL_OPENCODE_SERVER_ID,
      directory: '/test/repo',
      sessionId: 'session-1',
      repoId: 1,
      paneLayout: 'chat',
      mode: 'floating',
    })
  })

  it('opens the session as a paired chat and terminal tab in split layout', async () => {
    renderWorkbenchSession()

    await chooseWorkbenchItem('Chat and terminal')

    await waitFor(() => expect(persistedTabs()).toHaveLength(1))
    expect(persistedTabs()[0]).toMatchObject({
      sessionId: 'session-1',
      paneLayout: 'split',
      terminalTarget: { kind: 'repo', repoId: 1 },
    })
  })
})
