import { describe, expect, it } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useSessionStatus } from '@/stores/sessionStatusStore'
import { connectTestEventStream } from '@/test/render'
import { promptTextarea, makeAgent, renderPromptInput } from '@/test/promptInput'
import type { SessionMessageAssistant } from '@opencode-manager/shared/opencode'

const submitButton = () => document.querySelector('[data-submit-prompt]')
const inputRow = () => screen.getByTestId('composer-input-row')
const keysRow = () => screen.queryByTestId('composer-keys-row')
const micButton = () => screen.queryByRole('button', { name: /^(Start voice conversation|Start dictation)$/ })
const keyButtons = () => screen.queryAllByRole('toolbar', { name: 'Insert' })

function assistantUsageMessage(tokens: SessionMessageAssistant['tokens']): SessionMessageAssistant {
  return {
    id: 'msg_assistant',
    type: 'assistant',
    agent: 'build',
    model: { providerID: 'anthropic', id: 'claude-sonnet-4-5' },
    content: [{ type: 'text', text: 'A reply' }],
    time: { created: 1, completed: 2 },
    tokens,
  }
}

describe('PromptInput composer layout', () => {
  it('anchors the activity bar in the gap above the input row', async () => {
    useSessionStatus.getState().setStatus('test-session', { type: 'busy' })
    await renderPromptInput()

    const bar = await screen.findByRole('progressbar', { name: 'Session working' })
    expect(inputRow()).toContainElement(bar)
    expect(inputRow().firstElementChild).toBe(bar)
    expect(bar).toHaveClass('absolute', 'bottom-full')
    expect(bar.compareDocumentPosition(promptTextarea()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('holds only the config trigger, the input and the action buttons in the input row', async () => {
    await renderPromptInput()

    fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'hello' } })

    const config = screen.getByRole('button', { name: /^Session config:/ })
    expect(within(inputRow()).getAllByRole('button')).toEqual([config, submitButton()])
    expect(promptTextarea().previousElementSibling).toBe(config)
    expect(screen.queryByRole('button', { name: /^Agent:/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /permission/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /goal/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /sandbox/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /attach|upload/i })).toBeNull()
  })

  describe('primary action placement', () => {
    it('omits the submit button while the prompt is empty', async () => {
      await renderPromptInput()

      expect(await screen.findByPlaceholderText('Send a message...')).toBeInTheDocument()
      expect(submitButton()).toBeNull()
    })

    it('renders the submit button after the textarea in the same row', async () => {
      await renderPromptInput()

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'hello' } })

      const textarea = promptTextarea()
      const button = submitButton()
      if (!(button instanceof HTMLElement)) throw new Error('submit button is missing')

      expect(button.parentElement).toBe(textarea.parentElement)
      expect(textarea.nextElementSibling).toBe(button)
      expect(button.parentElement).toBe(inputRow())
    })

    it('sends the typed prompt from the row button', async () => {
      const { fetchFake } = await renderPromptInput()

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'row send' } })
      fireEvent.click(screen.getByTitle('Send'))

      await waitFor(() => expect(promptTextarea()).toHaveValue(''))
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
        text: 'row send',
      })
    })

    it('queues from the row button while a response streams', async () => {
      await renderPromptInput({ isStreamingResponse: true })

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'follow-up' } })

      expect(screen.getByTitle('Queue message')).toBeInTheDocument()
    })

    it('shows View for a pending permission even while the prompt is empty', async () => {
      const { eventStream } = await renderPromptInput()
      await screen.findByPlaceholderText('Send a message...')
      await connectTestEventStream(eventStream)
      act(() => {
        eventStream?.message({
          id: 'evt_permission',
          created: 1,
          type: 'permission.asked',
          data: { id: 'permission-1', sessionID: 'test-session', action: 'bash', resources: ['echo'], metadata: {} },
          directory: '/test',
        })
      })

      const view = await screen.findByTitle('View pending permission')
      expect(view).toHaveTextContent('View')
      expect(view).toHaveAttribute('data-submit-prompt')
      expect(view.parentElement).toBe(promptTextarea().parentElement)
    })
  })

  describe('model visibility', () => {
    it.each([true, false])('keeps the model selector visible while the session is active (mobile: %s)', async (mobile) => {
      await renderPromptInput({ isSessionActive: true, mobile })

      if (mobile) fireEvent.focus(promptTextarea())
      expect(await screen.findByRole('button', {
        name: mobile ? /^Change model: .*Claude Sonnet 4\.5/ : /^Session config: .*Claude Sonnet 4\.5/,
      })).toBeInTheDocument()
    })
  })

  describe('config trigger context usage', () => {
    it('shows the percentage with its tone and the meter on the config trigger', async () => {
      await renderPromptInput({
        transcript: {
          messages: [assistantUsageMessage({ input: 80000, output: 4000, reasoning: 0, cache: { read: 0, write: 0 } })],
        },
      })

      const trigger = await screen.findByRole('button', { name: /^Session config: .*Claude Sonnet 4\.5, context 42% used/ })
      const meter = screen.getByTestId('context-usage-meter')

      expect(trigger).toContainElement(meter)
      expect(screen.getByTestId('context-usage-meter-fill')).toHaveStyle({ width: '42%' })
      expect(screen.getByTestId('context-usage-meter-fill')).toHaveClass('bg-success')
    })

    it.each([
      [100000, 'bg-warning', 'context 50% used'],
      [176000, 'bg-destructive', 'context 88% used'],
    ])('tints the usage from %i total tokens', async (totalTokens, tone, label) => {
      await renderPromptInput({
        transcript: {
          messages: [assistantUsageMessage({ input: totalTokens, output: 0, reasoning: 0, cache: { read: 0, write: 0 } })],
        },
      })

      expect(await screen.findByRole('button', { name: new RegExp(`^Session config: .*${label}`) })).toBeInTheDocument()
      expect(screen.getByTestId('context-usage-meter-fill')).toHaveClass(tone)
    })

    it('caps the meter at full width when usage exceeds the context window', async () => {
      await renderPromptInput({
        transcript: {
          messages: [assistantUsageMessage({ input: 260000, output: 0, reasoning: 0, cache: { read: 0, write: 0 } })],
        },
      })

      await screen.findByRole('button', { name: /^Session config: .*context 130% used/ })
      expect(screen.getByTestId('context-usage-meter-fill')).toHaveStyle({ width: '100%' })
    })

    it('falls back to a compact token count without a known context limit', async () => {
      await renderPromptInput({
        models: [{ id: 'claude-sonnet-4-5', providerID: 'anthropic', name: 'Claude Sonnet 4.5', contextLimit: 0 }],
        transcript: {
          messages: [assistantUsageMessage({ input: 12400, output: 0, reasoning: 0, cache: { read: 0, write: 0 } })],
        },
      })

      expect(await screen.findByRole('button', { name: /^Session config: .*context 12k tokens used/ })).toBeInTheDocument()
      expect(screen.getByTestId('context-usage-meter-fill')).toHaveStyle({ width: '0%' })
    })

    it('measures usage up to the staged revert boundary', async () => {
      renderPromptInput({
        sessionRevert: { messageID: 'msg_reverted' },
        transcript: {
          messages: [
            assistantUsageMessage({ input: 80000, output: 4000, reasoning: 0, cache: { read: 0, write: 0 } }),
            { ...assistantUsageMessage({ input: 176000, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }), id: 'msg_reverted' },
          ],
        },
      })

      expect(await screen.findByRole('button', { name: /^Session config: .*context 42% used/ })).toBeInTheDocument()
    })

    it('hides the usage without context data', async () => {
      await renderPromptInput()

      expect(await screen.findByRole('button', { name: /^Session config: .*Claude Sonnet 4\.5/ })).toBeInTheDocument()
      expect(screen.queryByTestId('context-usage-meter')).not.toBeInTheDocument()
    })
  })

  describe('mobile key bar', () => {
    it('mounts the key bar below the input row while focused and keeps the model chip', async () => {
      await renderPromptInput({ mobile: true })

      expect(await screen.findByPlaceholderText('Send a message...')).toBeInTheDocument()
      expect(keyButtons()).toHaveLength(0)
      expect(keysRow()).toBeNull()
      expect(screen.queryByRole('button', { name: /^Change model:/ })).toBeNull()

      fireEvent.focus(promptTextarea())

      expect(keyButtons()).toHaveLength(1)
      expect(keysRow()).toContainElement(keyButtons()[0])
      expect(inputRow()).not.toContainElement(keyButtons()[0])
      expect(screen.getByRole('button', { name: 'cmd /' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'mention @' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'bash !' })).toBeInTheDocument()
      expect(inputRow()).toContainElement(screen.getByRole('button', { name: /^Change model: .*Claude Sonnet 4\.5/ }))
    })

    it('removes the key bar after the prompt blurs', async () => {
      await renderPromptInput({ mobile: true })

      fireEvent.focus(await screen.findByPlaceholderText('Send a message...'))
      expect(keyButtons()).toHaveLength(1)

      fireEvent.blur(promptTextarea())

      await waitFor(() => expect(keysRow()).toBeNull())
      await waitFor(() => expect(screen.getByTestId('composer-input-row')).toHaveAttribute('data-composer-state', 'collapsed'))
      expect(screen.queryByRole('button', { name: /^Change model:/ })).toBeNull()
    })

    it('keeps the composer at the bottom of the transcript', async () => {
      await renderPromptInput({ mobile: true })

      expect(await screen.findByPlaceholderText('Send a message...')).toBeInTheDocument()
      expect(screen.getByTestId('composer-input-row')).toHaveAttribute('data-composer-state', 'collapsed')
      expect(screen.queryByRole('button', { name: 'Scroll to bottom' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Back to latest' })).not.toBeInTheDocument()
    })

    it('keeps the plus, model and voice controls in the input row', async () => {
      await renderPromptInput({ mobile: true })

      await screen.findByPlaceholderText('Send a message...')
      fireEvent.focus(promptTextarea())
      const plus = screen.getByRole('button', { name: 'Attach image or PDF' })
      const model = screen.getByRole('button', { name: /^Change model:/ })

      expect(within(inputRow()).getAllByRole('button')).toEqual([plus, model, micButton()])
    })
  })

  describe('mobile voice button', () => {
    it('replaces the mic with Send once the prompt has content', async () => {
      await renderPromptInput({ mobile: true })

      await screen.findByPlaceholderText('Send a message...')
      expect(micButton()).not.toBeNull()

      fireEvent.change(promptTextarea(), { target: { value: 'hello' } })

      expect(submitButton()).not.toBeNull()
      expect(micButton()).toBeNull()
      expect(inputRow()).toContainElement(submitButton())
    })

    it('docks the request and hides the mic while a permission is pending', async () => {
      const { eventStream } = await renderPromptInput({ mobile: true })
      await screen.findByPlaceholderText('Send a message...')
      await connectTestEventStream(eventStream)
      act(() => {
        eventStream?.message({
          id: 'evt_permission',
          created: 1,
          type: 'permission.asked',
          data: { id: 'permission-1', sessionID: 'test-session', action: 'bash', resources: ['echo'], metadata: {} },
          directory: '/test',
        })
      })

      expect(await screen.findByTestId('composer-request-dock')).toBeInTheDocument()
      expect(screen.queryByTitle('View pending permission')).toBeNull()
      expect(micButton()).toBeNull()
    })
  })

  describe('stop action', () => {
    it.each([true, false])('shows Stop and keeps the mic in the input row while a turn runs (mobile: %s)', async (mobile) => {
      const { rerenderWith } = await renderPromptInput({ mobile, isSessionActive: true })

      await screen.findByPlaceholderText('Send a message...')
      const stop = screen.getByTitle('Stop')
      expect(inputRow()).toContainElement(stop)
      const mic = micButton()
      expect(mic).not.toBeNull()
      expect(inputRow()).toContainElement(mic)
      if (mobile) {
        expect(stop).toHaveClass('min-h-11', 'min-w-11')
      }

      await rerenderWith({ isSessionActive: false })

      expect(screen.queryByTitle('Stop')).toBeNull()
      expect(micButton()).not.toBeNull()
    })

    it('keeps Stop next to Queue while the prompt has text during a turn', async () => {
      await renderPromptInput({ isSessionActive: true, isStreamingResponse: true })

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'follow-up' } })

      const queue = screen.getByTitle('Queue message')
      expect(queue.nextElementSibling).toBe(screen.getByTitle('Stop'))
    })
  })

  describe('trailing action slot', () => {
    it('renders the trailing action as the last child of the input row', async () => {
      await renderPromptInput({
        trailingAction: <button type="button" aria-label="Read aloud">Read</button>,
      })

      await screen.findByPlaceholderText('Send a message...')
      const slot = screen.getByTestId('composer-trailing-slot')
      const action = screen.getByRole('button', { name: 'Read aloud' })

      expect(inputRow().lastElementChild).toBe(slot)
      expect(slot).toContainElement(action)
      expect(action.parentElement).toBe(slot)
    })

    it('reserves the mic-sized slot when the action is null', async () => {
      await renderPromptInput({ trailingAction: null })

      await screen.findByPlaceholderText('Send a message...')
      const slot = screen.getByTestId('composer-trailing-slot')

      expect(inputRow()).toContainElement(slot)
      expect(inputRow().lastElementChild).toBe(slot)
      expect(slot).toBeEmptyDOMElement()
      expect(slot).toHaveClass('h-11', 'w-11', 'shrink-0', 'md:h-10', 'md:w-10')
    })

    it('omits the slot when no trailing action is provided', async () => {
      await renderPromptInput()

      await screen.findByPlaceholderText('Send a message...')
      expect(screen.queryByTestId('composer-trailing-slot')).toBeNull()
    })
  })

  describe('control sizing', () => {
    it('keeps the mic at 44px before and after the prompt gains focus on mobile', async () => {
      await renderPromptInput({ mobile: true })

      await screen.findByPlaceholderText('Send a message...')
      const micBeforeFocus = micButton()
      expect(micBeforeFocus).toHaveClass('min-h-11', 'min-w-11')
      expect(micBeforeFocus).not.toHaveClass('min-h-[44px]')

      fireEvent.focus(promptTextarea())

      const micAfterFocus = micButton()
      expect(micAfterFocus).toHaveClass('min-h-11', 'min-w-11')
      expect(micAfterFocus).not.toHaveClass('min-h-[44px]')
    })

    it('keeps the key buttons at 36px after the prompt gains focus on mobile', async () => {
      await renderPromptInput({ mobile: true })

      fireEvent.focus(await screen.findByPlaceholderText('Send a message...'))

      const commandKey = screen.getByRole('button', { name: 'cmd /' })
      expect(commandKey).toHaveClass('min-h-9')
      expect(commandKey).not.toHaveClass('min-h-[44px]')
    })

    it('sizes the submit button at 36px on mobile', async () => {
      await renderPromptInput({ mobile: true })

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'hello' } })

      const send = submitButton()
      if (!(send instanceof HTMLElement)) throw new Error('submit button is missing')
      expect(send).toHaveClass('h-9')
      expect(send).not.toHaveClass('min-h-[44px]')
    })
  })

  describe('phone delivery', () => {
    it('steers by default while a response streams', async () => {
      const { fetchFake } = await renderPromptInput({ mobile: true, isStreamingResponse: true })

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'follow-up' } })
      expect(screen.getByRole('button', { name: 'Delivery options' })).toBeInTheDocument()
      expect(screen.getByTitle('Send')).toBeInTheDocument()

      fireEvent.click(screen.getByTitle('Send'))

      await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')).toBeDefined())
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
        text: 'follow-up',
        delivery: 'steer',
      })
    })

    it('queues when Queue for later is chosen', async () => {
      const { fetchFake } = await renderPromptInput({ mobile: true, isStreamingResponse: true })

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'later' } })
      fireEvent.click(screen.getByRole('button', { name: 'Delivery options' }))

      fireEvent.click(await screen.findByRole('menuitem', { name: 'Queue for later' }))

      await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')).toBeDefined())
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
        text: 'later',
        delivery: 'queue',
      })
    })

    it('opens the delivery menu on a long press', async () => {
      await renderPromptInput({ mobile: true, isStreamingResponse: true })

      fireEvent.change(await screen.findByPlaceholderText('Send a message...'), { target: { value: 'hold' } })
      const send = screen.getByTitle('Send')
      fireEvent.pointerDown(send)

      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 550))
      })
      expect(await screen.findByRole('menuitem', { name: 'Queue for later' })).toBeInTheDocument()

      fireEvent.pointerUp(send)
    })

    it('shows Stop only while the input is empty during a turn', async () => {
      await renderPromptInput({ mobile: true, isSessionActive: true, isStreamingResponse: true })

      await screen.findByPlaceholderText('Send a message...')
      expect(screen.getByTitle('Stop')).toBeInTheDocument()

      fireEvent.change(promptTextarea(), { target: { value: 'more' } })

      expect(screen.queryByTitle('Stop')).toBeNull()
    })

    it('renders the inline suggestion list inside the capsule above the textarea', async () => {
      await renderPromptInput({ mobile: true, agents: [makeAgent({ id: 'reviewer', description: 'Reviewer' })] })

      fireEvent.change(promptTextarea(), { target: { value: '@', selectionStart: 1 } })

      const list = await screen.findByTestId('prompt-suggestions')
      expect(inputRow()).toContainElement(list)
      expect(list).toHaveAttribute('data-placement', 'inline-up')
      expect(list.compareDocumentPosition(promptTextarea()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })
  })

  describe('prompt history navigation', () => {
    it('accumulates submitted prompts into per-session history', async () => {
      const { usePromptHistoryStore } = await import('@/stores/promptHistoryStore')
      usePromptHistoryStore.setState({ histories: {} })

      await renderPromptInput({ sessionID: 'test-session' })

      const textarea = promptTextarea()

      fireEvent.change(textarea, { target: { value: 'first message' } })
      fireEvent.click(screen.getByTitle('Send'))

      await waitFor(() => {
        expect(usePromptHistoryStore.getState().histories['test-session']).toContain('first message')
      })

      fireEvent.change(textarea, { target: { value: 'second message' } })
      fireEvent.click(screen.getByTitle('Send'))

      await waitFor(() => {
        const history = usePromptHistoryStore.getState().histories['test-session']
        expect(history).toContain('first message')
        expect(history).toContain('second message')
      })
    })

    it('cycles through session history with ArrowUp and back to empty with ArrowDown', async () => {
      const { usePromptHistoryStore } = await import('@/stores/promptHistoryStore')
      usePromptHistoryStore.setState({ histories: { 'test-session': ['first prompt', 'second prompt', 'third prompt'] } })

      await renderPromptInput({ sessionID: 'test-session' })

      const textarea = promptTextarea()

      fireEvent.keyDown(textarea, { key: 'ArrowUp' })
      expect(textarea.value).toBe('third prompt')

      fireEvent.keyDown(textarea, { key: 'ArrowUp' })
      expect(textarea.value).toBe('second prompt')

      fireEvent.keyDown(textarea, { key: 'ArrowUp' })
      expect(textarea.value).toBe('first prompt')

      fireEvent.keyDown(textarea, { key: 'ArrowUp' })
      expect(textarea.value).toBe('first prompt')

      fireEvent.keyDown(textarea, { key: 'ArrowDown' })
      expect(textarea.value).toBe('second prompt')

      fireEvent.keyDown(textarea, { key: 'ArrowDown' })
      expect(textarea.value).toBe('third prompt')

      fireEvent.keyDown(textarea, { key: 'ArrowDown' })
      expect(textarea.value).toBe('')
    })

    it('persists per-session history to localStorage', async () => {
      const { usePromptHistoryStore, PROMPT_HISTORY_STORAGE_KEY } = await import('@/stores/promptHistoryStore')
      const { z } = await import('zod')
      usePromptHistoryStore.setState({ histories: {} })
      localStorage.removeItem(PROMPT_HISTORY_STORAGE_KEY)

      usePromptHistoryStore.getState().addPrompt('session-a', 'hello from A')
      usePromptHistoryStore.getState().addPrompt('session-b', 'hello from B')

      const stored = localStorage.getItem(PROMPT_HISTORY_STORAGE_KEY)
      expect(stored).not.toBeNull()
      const parsed = z.record(z.string(), z.array(z.string())).parse(JSON.parse(stored ?? ''))
      expect(parsed['session-a']).toContain('hello from A')
      expect(parsed['session-b']).toContain('hello from B')
    })

    it('exits history mode when the user types', async () => {
      const { usePromptHistoryStore } = await import('@/stores/promptHistoryStore')
      usePromptHistoryStore.setState({ histories: { 'test-session': ['saved prompt'] } })

      await renderPromptInput({ sessionID: 'test-session' })

      const textarea = promptTextarea()

      fireEvent.keyDown(textarea, { key: 'ArrowUp' })
      expect(textarea.value).toBe('saved prompt')

      fireEvent.change(textarea, { target: { value: 'typing new' } })
      expect(textarea.value).toBe('typing new')

      fireEvent.keyDown(textarea, { key: 'ArrowUp' })
      expect(textarea.value).toBe('typing new')
    })
  })
})
