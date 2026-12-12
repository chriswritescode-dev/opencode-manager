import { describe, expect, it } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { connectTestEventStream } from '@/test/render'
import { promptTextarea, renderPromptInput } from '@/test/promptInput'
import type { JsonObject } from '@opencode-manager/shared/utils'
import type { TestEventStreamTransport } from '@/lib/opencode-event-stream'

const replyPath = '/api/opencode/api/session/test-session/permission/permission-1/reply'

async function pushPermission(
  eventStream: TestEventStreamTransport | undefined,
  data: JsonObject,
) {
  await connectTestEventStream(eventStream)
  act(() => {
    eventStream?.message({
      id: 'evt_permission',
      created: 1,
      type: 'permission.asked',
      data,
      directory: '/test',
    })
  })
}

function sessionPermission(overrides: JsonObject = {}): JsonObject {
  return {
    id: 'permission-1',
    sessionID: 'test-session',
    action: 'shell',
    resources: ['echo hello'],
    save: ['echo *'],
    metadata: {},
    ...overrides,
  }
}

describe('ComposerRequestDock', () => {
  it('parks the draft while docked and restores it after Allow Once', async () => {
    const { eventStream, fetchFake } = await renderPromptInput({ mobile: true })
    fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'draft text' } })

    await pushPermission(eventStream, sessionPermission())

    expect(await screen.findByTestId('composer-request-dock')).toBeInTheDocument()
    expect(promptTextarea()).toHaveClass('hidden')
    expect(screen.queryByTitle('View pending permission')).toBeNull()

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Allow Once' }))

    await waitFor(() => {
      expect(fetchFake.lastRequest('POST', replyPath)?.body).toEqual({ decision: 'once' })
    })
    await waitFor(() => expect(screen.queryByTestId('composer-request-dock')).toBeNull())
    expect(promptTextarea()).not.toHaveClass('hidden')
    expect(promptTextarea()).toHaveValue('draft text')
  })

  it('sends the typed reason with a reject decision from the deny bar', async () => {
    const { eventStream, fetchFake } = await renderPromptInput({ mobile: true })

    await pushPermission(eventStream, sessionPermission())

    const user = userEvent.setup()
    await user.type(await screen.findByLabelText('Tell it what to do instead'), 'use rg instead')
    await user.click(screen.getByRole('button', { name: 'Send denial' }))

    await waitFor(() => {
      expect(fetchFake.lastRequest('POST', replyPath)?.body).toEqual({
        decision: 'reject',
        message: 'use rg instead',
      })
    })
  })

  it('requires confirmation before replying with an always decision', async () => {
    const { eventStream, fetchFake } = await renderPromptInput({ mobile: true })

    await pushPermission(eventStream, sessionPermission())

    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Always Allow' }))

    const confirmation = await screen.findByRole('group', { name: 'Confirm always allow' })
    expect(
      within(confirmation).getByText('This will always allow the following patterns for this project.'),
    ).toBeInTheDocument()
    expect(within(confirmation).getByText('echo *')).toBeInTheDocument()
    expect(fetchFake.lastRequest('POST', replyPath)).toBeUndefined()

    await user.click(within(confirmation).getByRole('button', { name: 'Confirm always' }))

    await waitFor(() => {
      expect(fetchFake.lastRequest('POST', replyPath)?.body).toEqual({ decision: 'always' })
    })
  })

  it('shows the request details open by default and toggles them', async () => {
    const { eventStream } = await renderPromptInput({ mobile: true })

    await pushPermission(eventStream, sessionPermission())

    expect(await screen.findByText('echo hello')).toBeInTheDocument()
    expect(screen.getByText('Run Command')).toBeInTheDocument()
    const hideDetails = screen.getByRole('button', { name: 'Hide details' })
    expect(hideDetails).toHaveAttribute('aria-expanded', 'true')
    expect(screen.queryByText(/This will always allow/)).toBeNull()
    expect(screen.queryByText('echo *')).toBeNull()

    const user = userEvent.setup()
    await user.click(hideDetails)

    expect(screen.getByRole('button', { name: 'Details' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('echo hello')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Details' }))

    expect(screen.getByText('echo hello')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hide details' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('leaves the composer usable for another session request', async () => {
    const { eventStream } = await renderPromptInput({ mobile: true })

    await pushPermission(eventStream, sessionPermission({ id: 'permission-other', sessionID: 'other-session' }))

    expect(screen.queryByTestId('composer-request-dock')).toBeNull()
    expect(promptTextarea()).not.toHaveClass('hidden')
  })
})
