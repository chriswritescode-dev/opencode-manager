import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { readStoredValue } from '@/lib/persistentStorage'
import {
  WORKBENCH_DOCK_HEIGHT_STORAGE_KEY,
  WORKBENCH_STATE_STORAGE_KEY,
} from '@/lib/workbench/workbenchStorage'
import type { WorkbenchTabInput } from '@/lib/workbench/workbenchReducer'
import { installWindowSize } from '@/test/browserFakes'
import { WorkbenchProvider } from './WorkbenchContext'
import { useWorkbench } from './workbench-context'

const INPUT: WorkbenchTabInput = {
  title: 'Chat',
  projectLabel: 'Project',
  serverId: 'local',
  directory: '/tmp/project',
  sessionId: 'ses_1',
}

function Harness() {
  const workbench = useWorkbench()
  if (!workbench) return null

  const rect = workbench.state.tabs[0]?.floatingRect

  return (
    <div>
      <button onClick={() => workbench.openSession(INPUT)}>open</button>
      <button onClick={() => workbench.close(workbench.state.tabs[0]?.id ?? '')}>close</button>
      <button onClick={() => workbench.setDockHeight(420)}>dock-height</button>
      <span data-testid="tab-count">{workbench.state.tabs.length}</span>
      <span data-testid="dock-height">{workbench.state.dockHeight}</span>
      <span data-testid="rect">{rect ? `${rect.width}x${rect.height}` : ''}</span>
    </div>
  )
}

function renderHarness() {
  return render(
    <WorkbenchProvider>
      <Harness />
    </WorkbenchProvider>,
  )
}

describe('WorkbenchProvider', () => {
  it('writes workbench state and hydrates it on remount', async () => {
    const firstRender = renderHarness()
    fireEvent.click(screen.getByText('open'))
    await waitFor(() => expect(screen.getByTestId('tab-count')).toHaveTextContent('1'))
    await waitFor(() => expect(readStoredValue(WORKBENCH_STATE_STORAGE_KEY)).not.toBeNull())

    firstRender.unmount()
    renderHarness()
    await waitFor(() => expect(screen.getByTestId('tab-count')).toHaveTextContent('1'))
  })

  it('removes the storage key when the last tab closes', async () => {
    renderHarness()
    fireEvent.click(screen.getByText('open'))
    await waitFor(() => expect(screen.getByTestId('tab-count')).toHaveTextContent('1'))

    fireEvent.click(screen.getByText('close'))
    await waitFor(() => expect(screen.getByTestId('tab-count')).toHaveTextContent('0'))
    await waitFor(() => expect(readStoredValue(WORKBENCH_STATE_STORAGE_KEY)).toBeNull())
  })

  it('clamps floating windows when the viewport shrinks', async () => {
    renderHarness()
    fireEvent.click(screen.getByText('open'))
    await waitFor(() => expect(screen.getByTestId('rect')).toHaveTextContent('720x480'))

    installWindowSize(500, 400)
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })

    await waitFor(() => expect(screen.getByTestId('rect')).toHaveTextContent('500x368'))
  })

  it('persists the dock height separately from the tabs', async () => {
    renderHarness()
    fireEvent.click(screen.getByText('dock-height'))
    await waitFor(() =>
      expect(readStoredValue(WORKBENCH_DOCK_HEIGHT_STORAGE_KEY)).toBe('420'),
    )
  })
})
