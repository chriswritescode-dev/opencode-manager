import { fireEvent, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { KeyboardShortcutsProvider } from '@/contexts/KeyboardShortcutsContext'
import type { WorkbenchTabInput } from '@/lib/workbench/workbenchReducer'
import { renderWithProviders } from '@/test/render'
import { sessionPageRoutes } from '@/test/sessionPage'
import { WorkbenchProvider } from './WorkbenchContext'
import { WorkbenchPaneHostProvider, WorkbenchPaneSlot } from './WorkbenchPaneHost'
import { useWorkbench } from './workbench-context'

const INPUT: WorkbenchTabInput = {
  title: 'Chat',
  projectLabel: 'Project',
  repoId: 1,
  serverId: LOCAL_OPENCODE_SERVER_ID,
  directory: '/test/repo',
  sessionId: 'session-1',
}

function HostHarness() {
  const workbench = useWorkbench()
  const [container, setContainer] = useState<'first' | 'second'>('first')
  const tab = workbench?.state.tabs[0]

  return (
    <WorkbenchPaneHostProvider>
      <button onClick={() => workbench?.openSession(INPUT)}>open</button>
      <button
        onClick={() => setContainer((current) => (current === 'first' ? 'second' : 'first'))}
      >
        move
      </button>
      <div data-testid="first">
        {container === 'first' && tab ? <WorkbenchPaneSlot tabId={tab.id} className="slot" /> : null}
      </div>
      <div data-testid="second">
        {container === 'second' && tab ? <WorkbenchPaneSlot tabId={tab.id} className="slot" /> : null}
      </div>
    </WorkbenchPaneHostProvider>
  )
}

describe('WorkbenchPaneHost', () => {
  it('keeps one mounted pane host when the slot moves between containers', async () => {
    renderWithProviders(
      <KeyboardShortcutsProvider>
        <WorkbenchProvider>
          <HostHarness />
        </WorkbenchProvider>
      </KeyboardShortcutsProvider>,
      {
        route: '/repos/1/sessions/session-1',
        events: true,
        tts: true,
        fetchRoutes: sessionPageRoutes(),
      },
    )

    fireEvent.click(screen.getByText('open'))
    await waitFor(() =>
      expect(document.querySelector('[data-session-chat-pane]')).not.toBeNull(),
    )

    const host = document.querySelector<HTMLElement>('[data-workbench-pane-host]')
    const paneRoot = document.querySelector<HTMLElement>('[data-session-chat-pane]')
    expect(host).not.toBeNull()
    expect(paneRoot).not.toBeNull()
    if (!host || !paneRoot) throw new Error('missing pane mounting nodes')

    expect(screen.getByTestId('first')).toContainElement(host)

    fireEvent.click(screen.getByText('move'))
    await waitFor(() => expect(screen.getByTestId('second')).toContainElement(host))

    expect(screen.getByTestId('first')).not.toContainElement(host)
    expect(document.querySelectorAll('[data-workbench-pane-host]')).toHaveLength(1)
    expect(document.querySelector('[data-session-chat-pane]')).toBe(paneRoot)
  })
})
