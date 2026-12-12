import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { useComposerDraftStore } from '@/stores/composerDraftStore'
import { promptTextarea, renderPromptInput } from '@/test/promptInput'
import { makeSession } from '@/test/fixtures/api'
import { createCommandActionsMock } from '@/test/test-utils'
import type { FetchRouteResult } from '@/test/fetchFake'

const commandFixtures = [
  { name: 'alpha', description: 'Alpha' },
  { name: 'beta', description: 'Beta' },
]

async function attachImage(container: HTMLElement) {
  const fileInput = container.querySelector('input[type="file"]')
  if (!(fileInput instanceof HTMLInputElement)) throw new Error('file input is missing')
  fireEvent.change(fileInput, { target: { files: [new File(['img'], 'pic.png', { type: 'image/png' })] } })
  await screen.findByText('pic.png')
}

function dispatchLongPaste(text: string): Event {
  const pasteEvent = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(pasteEvent, 'clipboardData', {
    value: { getData: (type: string) => (type === 'text/plain' ? text : ''), items: [] },
  })
  act(() => {
    promptTextarea().dispatchEvent(pasteEvent)
  })
  return pasteEvent
}

function deferredRoute() {
  let resolve: (result: FetchRouteResult) => void = () => {}
  const respond = () => new Promise<FetchRouteResult>((settle) => {
    resolve = settle
  })
  return { respond, resolve: (result: FetchRouteResult) => resolve(result) }
}

describe('PromptInput per-session composer draft', () => {
  it('keeps the typed draft of each session', async () => {
    const { rerenderWith } = await renderPromptInput({ sessionID: 'session-a' })

    fireEvent.change(promptTextarea(), { target: { value: 'draft for A' } })

    await rerenderWith({ sessionID: 'session-b' })
    expect(promptTextarea()).toHaveValue('')

    fireEvent.change(promptTextarea(), { target: { value: 'draft for B' } })

    await rerenderWith({ sessionID: 'session-a' })
    expect(promptTextarea()).toHaveValue('draft for A')

    await rerenderWith({ sessionID: 'session-b' })
    expect(promptTextarea()).toHaveValue('draft for B')
  })

  it('keeps bash mode and attachments of each session', async () => {
    const { rerenderWith, container } = await renderPromptInput({ sessionID: 'session-a' })

    fireEvent.change(promptTextarea(), { target: { value: '!' } })
    await attachImage(container)
    expect(screen.getByTestId('composer-mode-badge')).toHaveTextContent('BASH')

    await rerenderWith({ sessionID: 'session-b' })
    expect(promptTextarea()).toHaveValue('')
    expect(screen.queryByTestId('composer-mode-badge')).not.toBeInTheDocument()
    expect(screen.queryByText('pic.png')).not.toBeInTheDocument()

    await rerenderWith({ sessionID: 'session-a' })
    expect(promptTextarea()).toHaveValue('!')
    expect(screen.getByPlaceholderText('Enter bash command...')).toBeInTheDocument()
    expect(screen.getByTestId('composer-mode-badge')).toHaveTextContent('BASH')
    expect(screen.getByText('pic.png')).toBeInTheDocument()
  })

  it('sends the restored draft to the session that owns it and clears only that draft', async () => {
    const { rerenderWith } = await renderPromptInput({ sessionID: 'session-a' })

    fireEvent.change(promptTextarea(), { target: { value: 'draft for A' } })

    await rerenderWith({ sessionID: 'session-b' })
    fireEvent.change(promptTextarea(), { target: { value: 'draft for B' } })

    await rerenderWith({ sessionID: 'session-a' })
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(promptTextarea()).toHaveValue(''))
    expect(useComposerDraftStore.getState().getDraft('session-a').prompt).toBe('')

    await rerenderWith({ sessionID: 'session-b' })
    expect(promptTextarea()).toHaveValue('draft for B')
  })

  it('clears a submitted draft after its session unmounted before the send resolved', async () => {
    const send = deferredRoute()
    const { rerenderWith } = await renderPromptInput({ sessionID: 'session-a', sendPrompt: send.respond })

    fireEvent.change(promptTextarea(), { target: { value: 'sent while leaving' } })
    fireEvent.click(screen.getByTitle('Send'))
    expect(useComposerDraftStore.getState().getDraft('session-a').prompt).toBe('sent while leaving')

    await rerenderWith({ sessionID: 'session-b' })
    await act(async () => {
      send.resolve({ json: { data: { id: 'inbox_1', sessionID: 'session-a', type: 'user', time: { created: 1 }, payload: { text: '' } } } })
    })

    await rerenderWith({ sessionID: 'session-a' })
    await waitFor(() => expect(promptTextarea()).toHaveValue(''))
  })

  it('clears a submitted bash command after its session unmounted before the send completed', async () => {
    const shell = deferredRoute()
    const { rerenderWith } = await renderPromptInput({ sessionID: 'session-a', sendShell: shell.respond })

    fireEvent.change(promptTextarea(), { target: { value: '!' } })
    fireEvent.change(screen.getByPlaceholderText('Enter bash command...'), { target: { value: '!ls' } })
    fireEvent.click(screen.getByTitle('Send'))

    await rerenderWith({ sessionID: 'session-b' })
    await act(async () => {
      shell.resolve({ status: 204 })
    })

    await rerenderWith({ sessionID: 'session-a' })
    await waitFor(() => expect(promptTextarea()).toHaveValue(''))
    expect(screen.queryByTestId('composer-mode-badge')).not.toBeInTheDocument()
  })

  it('keeps text typed after the submit when the send resolves', async () => {
    const send = deferredRoute()
    await renderPromptInput({ sessionID: 'session-a', sendPrompt: send.respond })

    fireEvent.change(promptTextarea(), { target: { value: 'sent message' } })
    fireEvent.click(screen.getByTitle('Send'))
    fireEvent.change(promptTextarea(), { target: { value: 'sent message plus an edit' } })

    await act(async () => {
      send.resolve({ json: { data: { id: 'inbox_1', sessionID: 'session-a', type: 'user', time: { created: 1 }, payload: { text: '' } } } })
    })

    await waitFor(() => expect(promptTextarea()).toHaveValue('sent message plus an edit'))
    expect(useComposerDraftStore.getState().getDraft('session-a').prompt).toBe('sent message plus an edit')
  })

  it('keeps the draft when Escape is pressed while the session is idle', async () => {
    await renderPromptInput({ sessionID: 'session-a' })

    fireEvent.change(promptTextarea(), { target: { value: 'an important draft' } })
    fireEvent.keyDown(promptTextarea(), { key: 'Escape' })

    expect(promptTextarea()).toHaveValue('an important draft')
  })

  it('reports suggestion list changes instead of clearing on Escape', async () => {
    const onSuggestionsOpenChange = vi.fn()
    await renderPromptInput({ sessionID: 'session-a', commands: commandFixtures, onSuggestionsOpenChange })
    expect(onSuggestionsOpenChange).toHaveBeenLastCalledWith(false)

    fireEvent.change(promptTextarea(), { target: { value: '/al', selectionStart: 3 } })

    await waitFor(() => expect(onSuggestionsOpenChange).toHaveBeenLastCalledWith(true))
    expect(promptTextarea()).toHaveValue('/al')
    expect(screen.getByTestId('prompt-suggestions')).toHaveTextContent('alpha')

    fireEvent.keyDown(promptTextarea(), { key: 'Escape' })

    await waitFor(() => expect(onSuggestionsOpenChange).toHaveBeenLastCalledWith(false))
    expect(promptTextarea()).toHaveValue('/al')
  })

  it('labels the attachment remove button with the filename', async () => {
    const { container } = await renderPromptInput({ sessionID: 'session-a' })

    await attachImage(container)

    expect(screen.getByRole('button', { name: 'Remove pic.png' })).toBeInTheDocument()
  })

  it('renders a compact thumbnail preview for an attached image', async () => {
    const { container } = await renderPromptInput({ sessionID: 'session-a' })

    await attachImage(container)

    const thumbnail = container.querySelector('img')
    expect(thumbnail).not.toBeNull()
    expect(thumbnail?.getAttribute('src')).toMatch(/^data:image\/png/)
    expect(thumbnail).toHaveClass('h-5', 'w-5', 'object-cover')
    expect(screen.getByRole('button', { name: 'Remove pic.png' })).toBeInTheDocument()
  })

  it('turns a long phone paste into a card and sends it after the prompt', async () => {
    const { fetchFake } = await renderPromptInput({ sessionID: 'session-a', mobile: true })
    const longText = Array.from({ length: 13 }, (_, index) => `line ${index + 1}`).join('\n')

    fireEvent.change(promptTextarea(), { target: { value: 'Summarize this' } })
    dispatchLongPaste(longText)

    expect(await screen.findByText('line 1')).toBeInTheDocument()
    expect(screen.getByText('13 lines')).toBeInTheDocument()
    expect(promptTextarea()).toHaveValue('Summarize this')

    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/session-a/prompt')).toBeDefined())
    expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/session-a/prompt')?.body).toMatchObject({
      text: `Summarize this\n\n${longText}`,
    })
  })

  it('keeps a long phone paste in the textarea in bash mode and sends it as the shell command', async () => {
    const { fetchFake } = await renderPromptInput({ sessionID: 'session-a', mobile: true })
    const longText = Array.from({ length: 13 }, (_, index) => `echo line ${index + 1}`).join('\n')

    fireEvent.change(promptTextarea(), { target: { value: '!' } })
    expect(screen.getByPlaceholderText('Enter bash command...')).toBeInTheDocument()

    const pasteEvent = dispatchLongPaste(longText)
    expect(pasteEvent.defaultPrevented).toBe(false)
    fireEvent.change(promptTextarea(), { target: { value: `!${longText}` } })

    expect(promptTextarea()).toHaveValue(`!${longText}`)
    expect(screen.queryByRole('button', { name: 'View pasted text 1' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/session-a/shell')).toBeDefined())
    expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/session-a/shell')?.body).toMatchObject({
      command: longText,
    })
  })

  it('keeps a long phone paste in the textarea for a slash command', async () => {
    const { fetchFake } = await renderPromptInput({ sessionID: 'session-a', mobile: true, commands: commandFixtures })
    const longText = Array.from({ length: 13 }, (_, index) => `argument ${index + 1}`).join('\n')

    fireEvent.change(promptTextarea(), { target: { value: '/alpha ' } })

    const pasteEvent = dispatchLongPaste(longText)
    expect(pasteEvent.defaultPrevented).toBe(false)
    fireEvent.change(promptTextarea(), { target: { value: `/alpha ${longText}` } })

    expect(screen.queryByRole('button', { name: 'View pasted text 1' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/session-a/command')).toBeDefined())
    expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/session-a/command')?.body).toMatchObject({
      name: 'alpha',
      text: longText,
    })
  })
})

describe('PromptInput new-session draft', () => {
  const draftSessionID = 'new-session:local'
  const draftSession = { directory: '/test', serverId: 'local', onCreated: () => {} }

  it('does not create a session before the first send', async () => {
    const { fetchFake } = await renderPromptInput({
      sessionID: draftSessionID,
      newSession: draftSession,
    })

    expect(fetchFake.findRequests('POST', '/api/opencode/api/session')).toHaveLength(0)
  })

  it('creates the session once for two rapid submits and sends both to it', async () => {
    const onCreated = vi.fn()
    const { fetchFake } = await renderPromptInput({
      sessionID: draftSessionID,
      newSession: { ...draftSession, onCreated },
      createSession: () => ({
        json: { data: makeSession({ id: 'ses_new', location: { directory: '/test' } }) },
      }),
    })

    fireEvent.change(promptTextarea(), { target: { value: 'hello' } })
    const send = screen.getByTitle('Send')
    fireEvent.click(send)
    fireEvent.click(send)

    await waitFor(() =>
      expect(fetchFake.findRequests('POST', '/api/opencode/api/session/ses_new/prompt')).toHaveLength(2),
    )
    expect(fetchFake.findRequests('POST', '/api/opencode/api/session')).toHaveLength(1)
    expect(onCreated).toHaveBeenCalledTimes(1)
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'ses_new' }))
  })

  it('starts expanded with command triggers available and shell triggers unavailable', async () => {
    const { fetchFake } = await renderPromptInput({
      sessionID: draftSessionID,
      mobile: true,
      newSession: draftSession,
      commands: commandFixtures,
    })

    expect(screen.getByTestId('composer-keys-row')).toBeInTheDocument()

    fireEvent.change(promptTextarea(), { target: { value: '/al', selectionStart: 3 } })

    await waitFor(() => expect(screen.getByTestId('prompt-suggestions')).toHaveTextContent('alpha'))

    fireEvent.change(promptTextarea(), { target: { value: '/', selectionStart: 1 } })

    await waitFor(() => expect(screen.getByTestId('prompt-suggestions')).toHaveTextContent('models'))
    const suggestions = screen.getByTestId('prompt-suggestions')
    expect(suggestions).toHaveTextContent('beta')
    expect(suggestions).toHaveTextContent('settings')
    expect(suggestions).not.toHaveTextContent('compact')
    expect(suggestions).not.toHaveTextContent('fork')
    expect(suggestions).not.toHaveTextContent('undo')
    expect(fetchFake.findRequests('POST', '/api/opencode/api/session')).toHaveLength(0)

    fireEvent.change(promptTextarea(), { target: { value: '' } })
    fireEvent.change(promptTextarea(), { target: { value: '!' } })
    expect(promptTextarea()).not.toHaveValue('!')
  })

  it('creates the session once to run a custom slash command', async () => {
    const onCreated = vi.fn()
    const { fetchFake } = await renderPromptInput({
      sessionID: draftSessionID,
      mobile: true,
      newSession: { ...draftSession, onCreated },
      commands: commandFixtures,
      createSession: () => ({
        json: { data: makeSession({ id: 'ses_new', location: { directory: '/test' } }) },
      }),
    })

    fireEvent.change(promptTextarea(), { target: { value: '/alpha hello' } })
    await waitFor(() => expect(screen.getByTitle('Send')).toBeEnabled())
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() =>
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/ses_new/command')?.body).toMatchObject({
        name: 'alpha',
        text: 'hello',
      }),
    )
    expect(fetchFake.findRequests('POST', '/api/opencode/api/session')).toHaveLength(1)
    await waitFor(() => expect(promptTextarea()).toHaveValue(''))
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'ses_new' }))
  })

  it('runs a draft-safe built-in command without creating a session', async () => {
    const commandActions = createCommandActionsMock()
    const { fetchFake } = await renderPromptInput({
      sessionID: draftSessionID,
      mobile: true,
      newSession: draftSession,
      commands: commandFixtures,
      commandActions,
    })

    fireEvent.change(promptTextarea(), { target: { value: '/settings' } })
    await waitFor(() => expect(screen.getByTitle('Send')).toBeEnabled())
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(commandActions.showSettings).toHaveBeenCalledWith(''))
    expect(fetchFake.findRequests('POST', '/api/opencode/api/session')).toHaveLength(0)
    await waitFor(() => expect(promptTextarea()).toHaveValue(''))
  })

  it('reports composer focus changes', async () => {
    const onFocusChange = vi.fn()
    await renderPromptInput({
      sessionID: draftSessionID,
      newSession: draftSession,
      onFocusChange,
    })

    fireEvent.focus(promptTextarea())
    expect(onFocusChange).toHaveBeenLastCalledWith(true)

    fireEvent.blur(promptTextarea())
    await waitFor(() => expect(onFocusChange).toHaveBeenLastCalledWith(false))
  })

  it('shows an externally enqueued attachment once and clears the queue', async () => {
    await renderPromptInput({ sessionID: 'session-a' })

    act(() => {
      useComposerDraftStore.getState().enqueueAttachment('session-a', {
        id: 'annotated-1',
        filename: 'annotated-image.png',
        mime: 'image/png',
        dataUrl: 'data:image/png;base64,AAAA',
      })
    })

    expect(await screen.findByText('annotated-image.png')).toBeInTheDocument()
    expect(screen.getAllByText('annotated-image.png')).toHaveLength(1)
    expect(useComposerDraftStore.getState().incoming['session-a']).toBeUndefined()
  })
})
