import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { act, fireEvent, screen } from '@testing-library/react'
import type { PermissionRequest, SessionMessageAssistantTool } from '@opencode-manager/shared/opencode'
import { activityLabel, explorationLabel } from '@/lib/explorationGroups'
import { TranscriptGroup } from './TranscriptGroup'
import { connectTestEventStream, renderWithProviders } from '@/test/render'
import { makeRepo, makeSettingsResponse, makeUserPreferences } from '@/test/fixtures/api'
import { permissionAsked } from '@/test/fixtures/events'
import { appRoutes } from '@/test/fixtures/appRoutes'

const readTool = (id: string, status: 'completed' | 'running' | 'error'): SessionMessageAssistantTool => {
  if (status === 'completed') {
    return {
      type: 'tool',
      id,
      name: 'read',
      state: { status, input: { filePath: '/repo/a.ts' }, content: [], metadata: {} },
      time: { created: 0, ran: 1, completed: 2 },
    }
  }
  if (status === 'error') {
    return {
      type: 'tool',
      id,
      name: 'read',
      state: { status, input: { filePath: '/repo/missing.ts' }, error: { type: 'tool.failed', message: 'File not found' }, metadata: {} },
      time: { created: 0, ran: 1, completed: 2 },
    }
  }
  return {
    type: 'tool',
    id,
    name: 'read',
    state: { status, input: { filePath: '/repo/a.ts' } },
    time: { created: 0, ran: 1 },
  }
}

function renderGroup(parts: SessionMessageAssistantTool[], options: { defaultExpanded?: boolean } = {}) {
  const completed = parts.every((part) => part.state.status === 'completed' || part.state.status === 'error')
  const failed = completed && parts.some((part) => part.state.status === 'error')
  const status = !completed ? 'running' : failed ? 'failed' : 'completed'
  return renderWithProviders(
    <TranscriptGroup
      members={parts.map((part) => ({ type: 'tool', messageID: 'msg_1', part }))}
      label={explorationLabel(parts)}
      status={status}
      defaultExpanded={options.defaultExpanded ?? false}
      shellOutcomes={new Map()}
    />,
    {
      auth: false,
      theme: false,
      toaster: false,
      fetchRoutes: [
        {
          method: 'GET',
          path: '/api/settings',
          respond: () => ({ json: makeSettingsResponse({ preferences: makeUserPreferences({ expandToolCalls: false }) }) }),
        },
      ],
    },
  )
}

function renderGroupWithToggledDefault(parts: SessionMessageAssistantTool[]) {
  function Harness() {
    const [defaultExpanded, setDefaultExpanded] = useState(false)
    const completed = parts.every((part) => part.state.status === 'completed' || part.state.status === 'error')
    const failed = completed && parts.some((part) => part.state.status === 'error')
    const status = !completed ? 'running' : failed ? 'failed' : 'completed'
    return (
      <>
        <button type="button" onClick={() => setDefaultExpanded((value) => !value)}>
          Toggle default expansion
        </button>
        <TranscriptGroup
          members={parts.map((part) => ({ type: 'tool', messageID: 'msg_1', part }))}
          label={explorationLabel(parts)}
          status={status}
          defaultExpanded={defaultExpanded}
          shellOutcomes={new Map()}
        />
      </>
    )
  }
  return renderWithProviders(<Harness />, {
    auth: false,
    theme: false,
    toaster: false,
    fetchRoutes: [
      {
        method: 'GET',
        path: '/api/settings',
        respond: () => ({ json: makeSettingsResponse({ preferences: makeUserPreferences({ expandToolCalls: false }) }) }),
      },
    ],
  })
}

describe('TranscriptGroup', () => {
  it('summarises a successful run and keeps the arrow marker', async () => {
    renderGroup([readTool('r1', 'completed'), readTool('r2', 'completed')])

    const summary = await screen.findByRole('button', { name: /Explored: 2 reads/ })
    expect(summary).toHaveTextContent('→')
    expect(summary).not.toHaveTextContent('✗')
  })

  it('marks a run with a failed member and counts it in the label', async () => {
    renderGroup([readTool('r1', 'completed'), readTool('r2', 'error')])

    const summary = await screen.findByRole('button', { name: /Explored: 2 reads, 1 failed/ })
    const marker = screen.getByText('✗')
    expect(marker).toHaveClass('text-destructive')
    expect(summary).not.toHaveTextContent('→')
  })

  it('keeps the spinner while an exploration run is still in progress', async () => {
    const { container } = renderGroup([readTool('r1', 'error'), readTool('r2', 'running')])

    expect(await screen.findByRole('button', { name: /Exploring: 2 reads/ })).toBeInTheDocument()
    expect(screen.queryByText('✗')).not.toBeInTheDocument()
    expect(container.querySelector('.animate-spin')).not.toBeNull()
  })

  it('expands the members when the summary is clicked', async () => {
    renderGroup([readTool('r1', 'completed'), readTool('r2', 'completed')])

    const summary = await screen.findByRole('button', { name: /Explored: 2 reads/ })
    expect(summary).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(summary)

    expect(summary).toHaveAttribute('aria-expanded', 'true')
  })

  it('starts expanded when defaultExpanded is set', async () => {
    renderGroup([readTool('r1', 'completed'), readTool('r2', 'completed')], { defaultExpanded: true })

    const summary = await screen.findByRole('button', { name: /Explored: 2 reads/ })
    expect(summary).toHaveAttribute('aria-expanded', 'true')
  })

  it('follows defaultExpanded changes on the mounted group', async () => {
    renderGroupWithToggledDefault([readTool('r1', 'completed'), readTool('r2', 'completed')])

    const summary = await screen.findByRole('button', { name: /Explored: 2 reads/ })
    expect(summary).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryAllByText('/repo/a.ts')).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Toggle default expansion' }))
    expect(summary).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getAllByText('/repo/a.ts')).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: 'Toggle default expansion' }))
    expect(summary).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryAllByText('/repo/a.ts')).toHaveLength(0)
  })

  it('keeps a permission-blocked tool member rendered while collapsed', async () => {
    const repo = makeRepo({ id: 1, fullPath: '/repo' })
    const runningPart: SessionMessageAssistantTool = {
      type: 'tool',
      id: 'call_1',
      name: 'shell',
      state: { status: 'running', input: { command: 'git status' }, metadata: {} },
      time: { created: 1, ran: 2 },
    }
    const permission: PermissionRequest = {
      id: 'permission_1',
      sessionID: 'ses_1',
      action: 'shell',
      resources: ['git status'],
      source: { type: 'tool', messageID: 'msg_1', id: 'call_1' },
    }
    const members = [{ type: 'tool' as const, messageID: 'msg_1', part: runningPart }]
    const result = renderWithProviders(
      <TranscriptGroup
        members={members}
        label={activityLabel(members, true)}
        status="running"
        defaultExpanded={false}
        shellOutcomes={new Map()}
      />,
      {
        auth: 'authenticated',
        theme: false,
        events: true,
        fetchRoutes: [
          {
            method: 'GET',
            path: '/api/settings',
            respond: () => ({
              json: makeSettingsResponse({ preferences: makeUserPreferences({ expandToolCalls: true }) }),
            }),
          },
          ...appRoutes({ repos: [repo], shells: [], sessions: [] }),
        ],
      },
    )
    await connectTestEventStream(result.eventStream)
    act(() => {
      result.eventStream?.message(permissionAsked(permission, { directory: repo.fullPath }))
    })
    await act(async () => {
      await Promise.resolve()
    })

    const summary = await screen.findByRole('button', { name: /Running command…/ })
    expect(summary).toHaveAttribute('aria-expanded', 'false')
    expect(await screen.findByText('awaiting permission')).toBeInTheDocument()
    expect(screen.getByText('Waiting for permission...')).toBeInTheDocument()
  })
})
