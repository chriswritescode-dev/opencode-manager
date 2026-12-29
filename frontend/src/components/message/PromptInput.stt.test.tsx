import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { DEFAULT_STT_CONFIG, DEFAULT_TTS_CONFIG } from '@/api/types/settings'
import type { UseVoiceConversationInput, VoiceConversationController } from '@/hooks/useVoiceConversation'
import { useTTS } from '@/hooks/useTTS'
import type { SessionMessageAssistant } from '@opencode-manager/shared/opencode'
import type { VoiceConversationFactory } from './VoiceConversation'
import { useDictation } from './useDictation'
import { useComposerDraftStore } from '@/stores/composerDraftStore'
import { useSendErrorStore } from '@/stores/sendErrorStore'
import { useSessionAgentStore } from '@/stores/sessionAgentStore'
import { useVoiceRequestStore } from '@/stores/voiceRequestStore'
import { createVoiceConversationControllerMock } from '@/test/test-utils'
import { promptTextarea, renderPromptInput, type PromptInputFixture, type PromptInputNavigateRef } from '@/test/promptInput'
import { installAudio, installAudioRecorder, installObjectUrl, installPointerCapture, installSpeechRecognition } from '@/test/browserFakes'
import { makeSettingsResponse, makeUserPreferences, makeSession } from '@/test/fixtures/api'
import { renderHookWithProviders } from '@/test/render'
import type { FetchRouteResult } from '@/test/fetchFake'

const externalStt = {
  ...DEFAULT_STT_CONFIG,
  enabled: true,
  provider: 'external' as const,
  endpoint: 'https://api.openai.com',
  apiKey: 'test-key',
  model: 'whisper-1',
}

interface VoiceHarness {
  factory: VoiceConversationFactory
  setController: (controller: Partial<VoiceConversationController>, capturedText?: string) => void
  input: () => UseVoiceConversationInput
}

function voiceHarness(): VoiceHarness {
  let controller: Partial<VoiceConversationController> = {}
  let capturedText = 'half a sentence'
  let latest: UseVoiceConversationInput | undefined
  const factory: VoiceConversationFactory = (input) => {
    latest = input
    return createVoiceConversationControllerMock({
      ...controller,
      editInTextBox: () => input.onEditInTextBox(capturedText),
    })
  }
  return {
    factory,
    setController: (next, text) => {
      controller = next
      if (text !== undefined) capturedText = text
    },
    input: () => {
      if (!latest) throw new Error('useVoiceConversation was not called')
      return latest
    },
  }
}

function assistantReply(tokens: SessionMessageAssistant['tokens']): SessionMessageAssistant {
  return {
    id: 'msg_voice_1',
    type: 'assistant',
    agent: 'build',
    model: { providerID: 'anthropic', id: 'claude-sonnet-4-5' },
    content: [{ type: 'text', text: 'hello there' }],
    time: { created: 1, completed: 2 },
    tokens,
  }
}

function deferredRoute() {
  let resolve: (result: FetchRouteResult) => void = () => {}
  const respond = () => new Promise<FetchRouteResult>((settle) => {
    resolve = settle
  })
  return { respond, resolve: (result: FetchRouteResult) => resolve(result) }
}

function promptInboxBody(sessionID: string) {
  return { data: { id: 'inbox_1', sessionID, type: 'user', time: { created: 1 }, payload: { text: '' } } }
}

describe('PromptInput voice conversation', () => {
  describe('microphone availability', () => {
    it('shows the voice microphone on desktop when speech-to-text is enabled', async () => {
      const voice = voiceHarness()
      await renderPromptInput({ voiceConversation: voice.factory })

      expect(screen.getByRole('button', { name: 'Start voice conversation' })).toBeInTheDocument()
    })

    it('shows the dictation microphone on phones instead of the voice conversation', async () => {
      const voice = voiceHarness()
      await renderPromptInput({ mobile: true, voiceConversation: voice.factory })

      expect(screen.getByRole('button', { name: 'Start dictation' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Start voice conversation' })).toBeNull()
    })

    it('hides the microphone when speech-to-text is disabled', async () => {
      const voice = voiceHarness()
      await renderPromptInput({ stt: 'disabled', voiceConversation: voice.factory })

      expect(screen.queryByRole('button', { name: 'Start voice conversation' })).toBeNull()
    })

    it('hides the microphone when the browser cannot capture speech', async () => {
      const voice = voiceHarness()
      await renderPromptInput({ stt: 'unsupported', voiceConversation: voice.factory })

      expect(screen.queryByRole('button', { name: 'Start voice conversation' })).toBeNull()
    })

    it('starts the conversation when the microphone is pressed', async () => {
      const voice = voiceHarness()
      const controller = createVoiceConversationControllerMock()
      voice.setController(controller)
      await renderPromptInput({ voiceConversation: voice.factory })

      fireEvent.click(screen.getByRole('button', { name: 'Start voice conversation' }))

      expect(controller.start).toHaveBeenCalledTimes(1)
    })
  })

  it('passes the published transcript to the voice conversation', async () => {
    const voice = voiceHarness()
    await renderPromptInput({
      voiceConversation: voice.factory,
      transcript: { messages: [assistantReply({ input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } })], status: 'busy' },
    })

    expect(voice.input().messages).toHaveLength(1)
    expect(voice.input().status).toBe('busy')
  })

  describe('voice requests from the drawer', () => {
    it('starts voice mode once for every request', async () => {
      const voice = voiceHarness()
      const controller = createVoiceConversationControllerMock()
      voice.setController(controller)
      await renderPromptInput({ mobile: true, voiceConversation: voice.factory })

      expect(controller.start).not.toHaveBeenCalled()

      act(() => {
        useVoiceRequestStore.getState().request()
      })
      expect(controller.start).toHaveBeenCalledTimes(1)

      act(() => {
        useVoiceRequestStore.getState().request()
      })
      expect(controller.start).toHaveBeenCalledTimes(2)
    })

    it('keeps the phone composer visible with its microphone hidden while voice runs', async () => {
      const voice = voiceHarness()
      const { rerenderWith } = await renderPromptInput({ mobile: true, voiceConversation: voice.factory })

      voice.setController({
        isActive: true,
        phase: 'listening',
        label: 'Listening',
        hint: 'Speak what you want the agent to do',
      })
      await rerenderWith()

      expect(promptTextarea()).toBeInTheDocument()
      expect(screen.getByTestId('floating-voice-orb')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Start dictation' })).toBeNull()
      expect(screen.queryByText('Speak what you want the agent to do')).toBeNull()

      voice.setController({})
      await rerenderWith()

      expect(screen.queryByTestId('floating-voice-orb')).toBeNull()
      expect(screen.getByRole('button', { name: 'Start dictation' })).toBeInTheDocument()
    })

    it('hands voice mode to the session created by the first draft turn', async () => {
      const onCreated = vi.fn()
      const voice = voiceHarness()
      voice.setController({ isActive: true, phase: 'listening', label: 'Listening' })
      const { fetchFake } = await renderPromptInput({
        sessionID: 'new-session:local',
        mobile: true,
        newSession: { directory: '/test', serverId: 'local', onCreated },
        createSession: () => ({
          json: { data: makeSession({ id: 'ses_new', location: { directory: '/test' } }) },
        }),
        voiceConversation: voice.factory,
      })

      await act(async () => {
        await voice.input().sendTurn('hello there', { busy: false })
      })

      await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'ses_new' })))
      expect(fetchFake.findRequests('POST', '/api/opencode/api/session')).toHaveLength(1)
      expect(useVoiceRequestStore.getState().requested).toBe(true)
    })

    it('renders no orb while the sessions drawer URL state is open', async () => {
      const voice = voiceHarness()
      voice.setController({ isActive: true, phase: 'listening', label: 'Listening' })
      const navigateRef: PromptInputNavigateRef = { current: null }
      await renderPromptInput({
        mobile: true,
        route: '/repos/1/sessions/ses_1?mobileTab=drawer',
        voiceConversation: voice.factory,
        navigateRef,
      })

      expect(screen.queryByTestId('floating-voice-orb')).toBeNull()

      act(() => navigateRef.current?.('/repos/1/sessions/ses_1'))

      expect(screen.getByTestId('floating-voice-orb')).toBeInTheDocument()
    })

    it('restores the orb position after the drawer closes', async () => {
      installPointerCapture()
      const voice = voiceHarness()
      voice.setController({ isActive: true, phase: 'listening', label: 'Listening', orbLabel: 'Send now' })
      const navigateRef: PromptInputNavigateRef = { current: null }
      await renderPromptInput({
        mobile: true,
        route: '/repos/1/sessions/ses_1',
        voiceConversation: voice.factory,
        navigateRef,
      })

      const orb = screen.getByTestId('floating-voice-orb')
      fireEvent.pointerDown(orb, { clientX: 240, clientY: 640, pointerId: 1 })
      fireEvent.pointerMove(orb, { clientX: 300, clientY: 560, pointerId: 1 })
      fireEvent.pointerUp(orb, { clientX: 300, clientY: 560, pointerId: 1 })

      const left = orb.style.left
      const top = orb.style.top
      expect(left).not.toBe('')

      act(() => navigateRef.current?.('/repos/1/sessions/ses_1?mobileTab=drawer'))

      expect(screen.queryByTestId('floating-voice-orb')).toBeNull()

      act(() => navigateRef.current?.('/repos/1/sessions/ses_1'))

      const restored = screen.getByTestId('floating-voice-orb')
      expect(restored.style.left).toBe(left)
      expect(restored.style.top).toBe(top)
      expect(voice.input().sessionID).toBe('test-session')
    })
  })

  describe('while a conversation is active', () => {
    it('replaces the composer with the conversation bar and keeps the draft after exit', async () => {
      const onVoiceConversationActiveChange = vi.fn()
      const voice = voiceHarness()
      const { rerenderWith } = await renderPromptInput({ voiceConversation: voice.factory, onVoiceConversationActiveChange })

      fireEvent.change(promptTextarea(), { target: { value: 'keep this draft' } })

      voice.setController({ isActive: true, phase: 'listening', label: 'Listening' })
      await rerenderWith()

      expect(screen.queryByPlaceholderText('Send a message...')).toBeNull()
      expect(screen.getByText('Listening')).toBeInTheDocument()
      expect(onVoiceConversationActiveChange).toHaveBeenLastCalledWith(true)

      voice.setController({})
      await rerenderWith()

      expect(promptTextarea()).toHaveValue('keep this draft')
      expect(onVoiceConversationActiveChange).toHaveBeenLastCalledWith(false)
    })

    it('moves the captured transcript into the text box', async () => {
      const voice = voiceHarness()
      const { rerenderWith } = await renderPromptInput({ voiceConversation: voice.factory })

      voice.setController({ isActive: true, phase: 'listening', canEditInTextBox: true }, 'dictated words')
      await rerenderWith()
      fireEvent.click(screen.getByRole('button', { name: 'Edit in text box' }))

      voice.setController({})
      await rerenderWith()

      expect(promptTextarea()).toHaveValue('dictated words')
    })

    it('appends the captured transcript after an existing draft', async () => {
      const voice = voiceHarness()
      const { rerenderWith } = await renderPromptInput({ voiceConversation: voice.factory })

      fireEvent.change(promptTextarea(), { target: { value: 'draft' } })

      voice.setController({ isActive: true, phase: 'listening', canEditInTextBox: true }, 'dictated words')
      await rerenderWith()
      fireEvent.click(screen.getByRole('button', { name: 'Edit in text box' }))

      voice.setController({})
      await rerenderWith()

      expect(promptTextarea()).toHaveValue('draft dictated words')
    })

    it('focuses the text box with the cursor after the transcript once the conversation closes', async () => {
      const voice = voiceHarness()
      const { rerenderWith } = await renderPromptInput({ voiceConversation: voice.factory })

      fireEvent.change(promptTextarea(), { target: { value: 'draft' } })

      voice.setController({ isActive: true, phase: 'listening', canEditInTextBox: true }, 'dictated words')
      await rerenderWith()
      fireEvent.click(screen.getByRole('button', { name: 'Edit in text box' }))

      voice.setController({})
      await rerenderWith()

      await waitFor(() => {
        const input = promptTextarea()
        expect(input).toHaveFocus()
        expect(input.selectionStart).toBe('draft dictated words'.length)
        expect(input.selectionEnd).toBe('draft dictated words'.length)
      })
    })
  })

  describe('sending a voice turn', () => {
    it('steers the turn while the session is busy and leaves the draft untouched', async () => {
      const voice = voiceHarness()
      const { fetchFake, rerenderWith } = await renderPromptInput({ voiceConversation: voice.factory })

      fireEvent.change(promptTextarea(), { target: { value: 'my draft' } })

      await voice.input().sendTurn('add a retry', { busy: true })

      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
        text: 'add a retry',
        delivery: 'steer',
      })
      await rerenderWith()
      expect(promptTextarea()).toHaveValue('my draft')
      expect(useSessionAgentStore.getState().agents['test-session']).toBe('build')
    })

    it('sends the turn without a delivery while the session is idle', async () => {
      const voice = voiceHarness()
      const { fetchFake } = await renderPromptInput({ voiceConversation: voice.factory })

      await voice.input().sendTurn('add a retry', { busy: false })

      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
        text: 'add a retry',
      })
      expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).not.toHaveProperty('delivery')
    })

    it('rejects when the send fails so the conversation can report it', async () => {
      const voice = voiceHarness()
      await renderPromptInput({
        voiceConversation: voice.factory,
        sendPrompt: () => ({ status: 500, json: { error: 'offline' } }),
      })

      await expect(voice.input().sendTurn('add a retry', { busy: false })).rejects.toThrow()
    })
  })
})

describe('PromptInput phone dictation', () => {
  async function renderPhoneDictation(fixture: Partial<PromptInputFixture> = {}) {
    const recorder = installAudioRecorder()
    const result = await renderPromptInput({ mobile: true, settings: { stt: externalStt }, ...fixture })
    return { ...result, recorder }
  }

  function dictationMic() {
    return screen.getByRole('button', { name: 'Start dictation' })
  }

  it('sends the transcript when the microphone is held and released', async () => {
    const { fetchFake, recorder } = await renderPhoneDictation()

    await act(async () => {
      fireEvent.pointerDown(dictationMic(), { clientX: 120, clientY: 200, pointerId: 1 })
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 280))
    })
    await act(async () => {
      fireEvent.pointerUp(dictationMic(), { clientX: 120, clientY: 200, pointerId: 1 })
    })

    await waitFor(() => expect(recorder.instances).toHaveLength(1))
    await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
      text: 'dictated words',
    }))
    expect(promptTextarea()).toHaveValue('')
  })

  it('steers the held dictation transcript while the session is active', async () => {
    const { fetchFake, recorder } = await renderPhoneDictation({ isSessionActive: true })

    await act(async () => {
      fireEvent.pointerDown(dictationMic(), { clientX: 120, clientY: 200, pointerId: 1 })
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 280))
    })
    await act(async () => {
      fireEvent.pointerUp(dictationMic(), { clientX: 120, clientY: 200, pointerId: 1 })
    })

    await waitFor(() => expect(recorder.instances).toHaveLength(1))
    await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
      text: 'dictated words',
      delivery: 'steer',
    }))
  })

  it('locks on a tap and inserts the transcript without sending', async () => {
    const { fetchFake, recorder } = await renderPhoneDictation()

    await act(async () => {
      fireEvent.pointerDown(dictationMic(), { clientX: 120, clientY: 200, pointerId: 1 })
      fireEvent.pointerUp(dictationMic(), { clientX: 120, clientY: 200, pointerId: 1 })
    })

    expect(await screen.findByTestId('dictation-scope-bar')).toBeInTheDocument()
    expect(promptTextarea()).toHaveValue('')

    await waitFor(() => expect(recorder.instances).toHaveLength(1))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    fireEvent.click(screen.getByRole('button', { name: 'Stop dictation and insert text' }))

    await waitFor(() => expect(promptTextarea()).toHaveValue('dictated words'))
    expect(fetchFake.findRequests('POST', '/api/opencode/api/session/test-session/prompt')).toHaveLength(0)
  })

  it('locks into the scope bar when released before getUserMedia resolves', async () => {
    const { fetchFake, recorder } = await renderPhoneDictation()
    recorder.getUserMedia.mockImplementation(() => new Promise<never>(() => undefined))

    await act(async () => {
      fireEvent.pointerDown(dictationMic(), { clientX: 120, clientY: 200, pointerId: 1 })
    })
    expect(dictationMic()).toBeEnabled()
    expect(dictationMic()).toHaveAttribute('aria-pressed', 'true')

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
      fireEvent.pointerUp(dictationMic(), { clientX: 120, clientY: 200, pointerId: 1 })
    })

    expect(await screen.findByTestId('dictation-scope-bar')).toBeInTheDocument()
    expect(fetchFake.findRequests('POST', '/api/opencode/api/session/test-session/prompt')).toHaveLength(0)
    expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(0)
  })

  it('locks into the scope bar when pointer capture is lost mid-press', async () => {
    const { recorder } = await renderPhoneDictation()
    recorder.getUserMedia.mockImplementation(() => new Promise<never>(() => undefined))

    await act(async () => {
      fireEvent.pointerDown(dictationMic(), { clientX: 120, clientY: 200, pointerId: 1 })
    })
    await act(async () => {
      fireEvent.lostPointerCapture(dictationMic(), { pointerId: 1 })
    })

    expect(await screen.findByTestId('dictation-scope-bar')).toBeInTheDocument()
  })

  it('resets to idle when microphone startup fails', async () => {
    const { recorder } = await renderPhoneDictation()
    recorder.getUserMedia.mockRejectedValue(new Error('permission denied'))

    await act(async () => {
      fireEvent.pointerDown(dictationMic(), { clientX: 120, clientY: 200, pointerId: 1 })
    })
    await waitFor(() => expect(dictationMic()).not.toHaveAttribute('aria-pressed'))
    expect(dictationMic()).toBeEnabled()

    await act(async () => {
      fireEvent.pointerUp(dictationMic(), { clientX: 120, clientY: 200, pointerId: 1 })
    })
    expect(screen.queryByTestId('dictation-scope-bar')).toBeNull()
  })

  it('cancels on a left swipe without inserting or sending', async () => {
    const { fetchFake, recorder } = await renderPhoneDictation()

    await act(async () => {
      fireEvent.pointerDown(dictationMic(), { clientX: 200, clientY: 200, pointerId: 1 })
      fireEvent.pointerMove(dictationMic(), { clientX: 120, clientY: 200, pointerId: 1 })
      fireEvent.pointerUp(dictationMic(), { clientX: 120, clientY: 200, pointerId: 1 })
    })

    await waitFor(() => expect(recorder.getUserMedia).toHaveBeenCalled())
    expect(screen.queryByTestId('dictation-scope-bar')).toBeNull()
    expect(promptTextarea()).toHaveValue('')
    expect(fetchFake.findRequests('POST', '/api/opencode/api/session/test-session/prompt')).toHaveLength(0)
  })

  it('marks the dictation mic busy while transcribing and ignores new starts', async () => {
    const transcribe = deferredRoute()
    const recorder = installAudioRecorder()
    const { fetchFake } = await renderPromptInput({
      mobile: true,
      settings: { stt: externalStt },
      transcribe: transcribe.respond,
    })

    await act(async () => {
      fireEvent.pointerDown(dictationMic(), { clientX: 120, clientY: 200, pointerId: 1 })
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 280))
    })
    await act(async () => {
      fireEvent.pointerUp(dictationMic(), { clientX: 120, clientY: 200, pointerId: 1 })
    })

    await waitFor(() => expect(dictationMic()).toBeDisabled())
    expect(dictationMic()).toHaveAttribute('aria-busy', 'true')

    fireEvent.pointerDown(dictationMic(), { clientX: 120, clientY: 200, pointerId: 2 })
    fireEvent.pointerUp(dictationMic(), { clientX: 120, clientY: 200, pointerId: 2 })

    expect(recorder.getUserMedia).toHaveBeenCalledTimes(1)

    await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/stt/transcribe')).toBeDefined())
    await act(async () => {
      transcribe.resolve({ json: { text: 'dictated words' } })
    })

    await waitFor(() => expect(dictationMic()).toBeEnabled())
    await waitFor(() => expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
      text: 'dictated words',
    }))
  })
})

describe('useDictation audio arbitration', () => {
  it('stops read-aloud playback before dictation starts', async () => {
    const audio = installAudio()
    installAudioRecorder()
    installObjectUrl()
    installSpeechRecognition()
    const settings = makeSettingsResponse({
      preferences: makeUserPreferences({
        stt: externalStt,
        tts: {
          ...DEFAULT_TTS_CONFIG,
          enabled: true,
          provider: 'external',
          apiKey: 'test-key',
          voice: 'alloy',
          model: 'tts-1',
        },
      }),
    })
    const { result } = renderHookWithProviders(() => ({ dictation: useDictation(), tts: useTTS() }), {
      tts: true,
      fetchRoutes: [
        { method: 'GET', path: '/api/settings', respond: () => ({ json: settings }) },
        { method: 'POST', path: '/api/tts/synthesize', respond: () => ({ blob: new Blob(['audio']), headers: { 'Content-Type': 'audio/mpeg' } }) },
      ],
    })

    await waitFor(() => expect(result.current.tts.isEnabled).toBe(true))
    let speech: Promise<boolean> = Promise.resolve(false)
    await act(async () => {
      speech = result.current.tts.speak('read this aloud')
    })
    await waitFor(() => expect(result.current.tts.state).toBe('playing'))

    await act(async () => {
      await result.current.dictation.start()
    })

    expect(result.current.tts.state).toBe('idle')
    expect(audio.pause).toHaveBeenCalled()
    await act(async () => {
      await speech
    })
  })
})

describe('PromptInput submission', () => {
  it('keeps submitted text until send succeeds', async () => {
    const send = deferredRoute()
    await renderPromptInput({ sendPrompt: send.respond })

    fireEvent.change(promptTextarea(), { target: { value: 'retry me' } })
    fireEvent.click(screen.getByTitle('Send'))

    expect(promptTextarea()).toHaveValue('retry me')

    await act(async () => {
      send.resolve(promptInboxBody('test-session'))
    })
  })

  it('clears submitted text after send success', async () => {
    await renderPromptInput()

    fireEvent.change(promptTextarea(), { target: { value: 'sent message' } })
    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(promptTextarea()).toHaveValue(''))
  })

  it('clears submitted text once the server confirms it is processing', async () => {
    const send = deferredRoute()
    const { rerenderWith } = await renderPromptInput({ sendPrompt: send.respond })

    fireEvent.change(promptTextarea(), { target: { value: 'do the thing' } })
    fireEvent.click(screen.getByTitle('Send'))
    expect(promptTextarea()).toHaveValue('do the thing')

    await rerenderWith({ isSessionActive: true })

    await waitFor(() => expect(promptTextarea()).toHaveValue(''))
    await act(async () => {
      send.resolve(promptInboxBody('test-session'))
    })
  })

  it('allows steering a follow-up while a non-queued send is pending', async () => {
    const send = deferredRoute()
    const { fetchFake, rerenderWith } = await renderPromptInput({ sendPrompt: send.respond })

    fireEvent.change(promptTextarea(), { target: { value: 'first message' } })
    fireEvent.click(screen.getByTitle('Send'))

    await rerenderWith({ isSessionActive: true })

    fireEvent.change(promptTextarea(), { target: { value: 'follow-up' } })
    const sendButton = screen.getByTitle('Send')
    expect(sendButton).not.toBeDisabled()

    fireEvent.click(sendButton)

    await waitFor(() => expect(fetchFake.findRequests('POST', '/api/opencode/api/session/test-session/prompt')).toHaveLength(2))
    expect(fetchFake.lastRequest('POST', '/api/opencode/api/session/test-session/prompt')?.body).toMatchObject({
      text: 'follow-up',
      delivery: 'steer',
    })
    await act(async () => {
      send.resolve(promptInboxBody('test-session'))
    })
  })

  it('restores a failed prompt when the input is empty', async () => {
    await renderPromptInput()
    expect(promptTextarea()).toHaveValue('')

    act(() => {
      useSendErrorStore.getState().setError({
        sessionID: 'test-session',
        title: 'Error',
        message: 'Queued send failed',
        failedPrompt: 'queued message',
      })
    })

    await waitFor(() => expect(promptTextarea()).toHaveValue('queued message'))
  })

  it('clears the restored prompt when the send error resolves', async () => {
    await renderPromptInput()
    act(() => {
      useSendErrorStore.getState().setError({
        sessionID: 'test-session',
        title: 'Connection Failed',
        message: 'Could not connect.',
        failedPrompt: 'recovered prompt',
        kind: 'network',
      })
    })

    await waitFor(() => expect(promptTextarea()).toHaveValue('recovered prompt'))

    act(() => {
      useSendErrorStore.getState().clearError('test-session')
    })

    await waitFor(() => expect(promptTextarea()).toHaveValue(''))
  })

  it('keeps stop available while active with prompt content', async () => {
    await renderPromptInput({ isSessionActive: true })

    fireEvent.change(promptTextarea(), { target: { value: 'draft while active' } })

    expect(screen.getAllByTitle('Stop')).toHaveLength(1)
  })

  it('clears the draft store for the session after a successful send', async () => {
    await renderPromptInput({ sessionID: 'test-session' })

    fireEvent.change(promptTextarea(), { target: { value: 'stored draft' } })
    expect(useComposerDraftStore.getState().getDraft('test-session').prompt).toBe('stored draft')

    fireEvent.click(screen.getByTitle('Send'))

    await waitFor(() => expect(useComposerDraftStore.getState().getDraft('test-session').prompt).toBe(''))
  })
})
