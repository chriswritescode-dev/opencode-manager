import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useReducer, useEffect } from 'react'
import { VOICE_MODE_INSTRUCTION_KEY, VOICE_NO_SPEECH_TIMEOUT_MS } from '@opencode-manager/shared/opencode'
import type { SessionMessageAssistant } from '@opencode-manager/shared/opencode'
import type { SpeakMessageOptions, TTSContextValue } from '@/contexts/tts-context'
import type { SttEndOfSpeechReason } from '@/lib/webSpeechRecognizer'
import type { StartRecordingOptions } from '@/hooks/useSTT'
import { useVoiceConversationStore } from '@/stores/voiceConversationStore'
import { useVoiceConversation } from './useVoiceConversation'
import type { UseVoiceConversationInput, VoiceConversationCollaborators } from './useVoiceConversation'

type ListSequence = () => Promise<string[]>

interface MockSttValues {
  isRecording: boolean
  isStarting: boolean
  isProcessing: boolean
  isEndpointing: boolean
  isExternalProvider: boolean
  isEnabled: boolean
  isSupported: boolean
  isError: boolean
  error: string | null
  transcript: string
  interimTranscript: string
  state: 'idle' | 'listening' | 'processing' | 'error'
}

const harness = {
  putSessionInstruction: vi.fn<(sessionID: string, key: string, value: string, serverId?: string) => Promise<void>>(),
  removeSessionInstruction: vi.fn<(sessionID: string, key: string, serverId?: string) => Promise<void>>(),
  listSessionInstructionKeys: vi.fn<ListSequence>(),
  startRecording: vi.fn<(options?: StartRecordingOptions) => Promise<boolean>>(),
  stopRecording: vi.fn<() => void>(),
  abortRecording: vi.fn<() => void>(),
  speakMessage: vi.fn<TTSContextValue['speakMessage']>(),
  ttsStop: vi.fn<() => void>(),
  ttsUnlock: vi.fn<() => void>(),
  ttsPause: vi.fn<() => void>(),
  ttsResume: vi.fn<() => void>(),
  sendTurn: vi.fn<(text: string, options: { busy: boolean }) => Promise<void>>(),
  interrupt: vi.fn<() => Promise<void>>(),
  onEditInTextBox: vi.fn<(text: string) => void>(),
}

const collaborators: Partial<VoiceConversationCollaborators> = {
  useStt: useMockStt,
  useTts: () => ttsValue,
  putSessionInstruction: harness.putSessionInstruction,
  removeSessionInstruction: harness.removeSessionInstruction,
  listSessionInstructionKeys: harness.listSessionInstructionKeys,
}

const sttListeners = new Set<() => void>()

const sttValue: MockSttValues = {
  isRecording: false,
  isStarting: false,
  isProcessing: false,
  isEndpointing: false,
  isExternalProvider: false,
  isEnabled: true,
  isSupported: true,
  isError: false,
  error: null,
  transcript: '',
  interimTranscript: '',
  state: 'idle',
}

const ttsValue: TTSContextValue = {
  isEnabled: true,
  isPlaying: false,
  isPaused: false,
  isLoading: false,
  isIdle: true,
  state: 'idle',
  error: null,
  currentText: null,
  originalText: null,
  activeMessageId: null,
  activeSourceId: null,
  activeHighlight: null,
  sentenceIndex: 0,
  totalSentences: 0,
  canPrevious: false,
  canNext: false,
  speak: vi.fn<TTSContextValue['speak']>(),
  speakWithConfig: vi.fn<TTSContextValue['speakWithConfig']>(),
  speakMessage: harness.speakMessage,
  speakTargets: vi.fn(async () => true),
  queueMessage: vi.fn<TTSContextValue['queueMessage']>(),
  nextSentence: vi.fn(),
  previousSentence: vi.fn(),
  retry: vi.fn(),
  stop: harness.ttsStop,
  unlock: harness.ttsUnlock,
  pause: harness.ttsPause,
  resume: harness.ttsResume,
}
function useMockStt() {
  const [, forceRender] = useReducer((value: number) => value + 1, 0)
  useEffect(() => {
    sttListeners.add(forceRender)
    return () => {
      sttListeners.delete(forceRender)
    }
  }, [])
  return {
    ...sttValue,
    startRecording: harness.startRecording,
    stopRecording: harness.stopRecording,
    abortRecording: harness.abortRecording,
    reset: vi.fn<() => void>(),
    clear: vi.fn<() => void>(),
  }
}

function updateStt(patch: Partial<MockSttValues>) {
  Object.assign(sttValue, patch)
  act(() => {
    for (const listener of sttListeners) listener()
  })
}

function lastStartOptions(): StartRecordingOptions {
  const calls = harness.startRecording.mock.calls
  return calls[calls.length - 1]?.[0] ?? {}
}

async function endOfSpeech(reason: SttEndOfSpeechReason, finalText: string) {
  const options = lastStartOptions()
  await act(async () => {
    options.onEndOfSpeech?.(reason, finalText)
  })
}

function speechEndHandler(callIndex = 0): NonNullable<SpeakMessageOptions['onEnd']> {
  const options = harness.speakMessage.mock.calls[callIndex]?.[2]
  if (!options?.onEnd) throw new Error('speakMessage was not called with an onEnd handler')
  return options.onEnd
}

function assistantMessage(id: string, text: string): SessionMessageAssistant {
  return {
    id,
    type: 'assistant',
    agent: 'build',
    model: { id: 'claude', providerID: 'anthropic' },
    content: [{ type: 'text', text }],
    time: { created: 1, completed: 2 },
  }
}

function createProps(
  overrides: Partial<UseVoiceConversationInput> = {},
): UseVoiceConversationInput {
  return {
    sessionID: 'ses_1',
    serverId: 'local',
    messages: [],
    pending: [],
    status: 'idle',
    hasPendingApproval: false,
    pauseMs: 1200,
    sendTurn: harness.sendTurn,
    interrupt: harness.interrupt,
    onEditInTextBox: harness.onEditInTextBox,
    ...overrides,
  }
}

describe('useVoiceConversation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.assign(sttValue, {
      isRecording: false,
      isStarting: false,
      isProcessing: false,
      isEndpointing: false,
      isExternalProvider: false,
      isEnabled: true,
      isSupported: true,
      isError: false,
      error: null,
      transcript: '',
      interimTranscript: '',
      state: 'idle',
    } satisfies MockSttValues)
    Object.assign(ttsValue, {
      isEnabled: true,
      isPlaying: false,
      isPaused: false,
      error: null,
    })
    useVoiceConversationStore.setState({ readRepliesAloud: true, activeVoiceCount: 0 })
    sttListeners.clear()
    harness.putSessionInstruction.mockResolvedValue(undefined)
    harness.removeSessionInstruction.mockResolvedValue(undefined)
    harness.listSessionInstructionKeys.mockResolvedValue([])
    harness.sendTurn.mockResolvedValue(undefined)
    harness.interrupt.mockResolvedValue(undefined)
    harness.startRecording.mockResolvedValue(true)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('starts listening and opens capture with the pause budget when idle', async () => {
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())

    await waitFor(() => expect(result.current.phase).toBe('listening'))
    expect(result.current.isActive).toBe(true)
    expect(harness.ttsUnlock).toHaveBeenCalledTimes(1)
    expect(result.current.label).toBe('Listening')
    expect(harness.startRecording).toHaveBeenCalledTimes(1)
    expect(lastStartOptions().endpointing).toEqual({ pauseMs: 1200, noSpeechTimeoutMs: 10_000 })
    expect(harness.putSessionInstruction).toHaveBeenCalledWith(
      'ses_1',
      VOICE_MODE_INSTRUCTION_KEY,
      expect.any(String),
      'local',
    )
  })

  it('sends a finished utterance and works on the reply', async () => {
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))

    await endOfSpeech('pause', 'hello there')

    await waitFor(() => expect(result.current.phase).toBe('working'))
    expect(harness.sendTurn).toHaveBeenCalledWith('hello there', { busy: false })
    expect(result.current.label).toBe('Working')
  })

  it('reads a completed reply and listens again once it ends', async () => {
    const { result, rerender } = renderHook(
      (props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators),
      { initialProps: createProps() },
    )

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    await endOfSpeech('pause', 'hello there')
    await waitFor(() => expect(result.current.phase).toBe('working'))

    rerender(createProps({ messages: [assistantMessage('msg_1', 'Done')] }))

    await waitFor(() => expect(result.current.phase).toBe('speaking'))
    expect(harness.speakMessage).toHaveBeenCalledWith('msg_1', 'Done', expect.any(Object))
    expect(result.current.label).toBe('Speaking')
    expect(result.current.canStopAgent).toBe(false)

    act(() => speechEndHandler(0)('completed'))

    await waitFor(() => expect(result.current.phase).toBe('listening'))
    expect(harness.startRecording).toHaveBeenCalledTimes(2)
    expect(result.current.label).toBe('Listening')
  })

  it('marks replies as heard without speaking when text-to-speech is disabled', async () => {
    ttsValue.isEnabled = false
    const { result, rerender } = renderHook(
      (props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators),
      { initialProps: createProps() },
    )

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    await endOfSpeech('pause', 'hello there')
    await waitFor(() => expect(result.current.phase).toBe('working'))

    rerender(createProps({ messages: [assistantMessage('msg_1', 'Done')] }))

    await waitFor(() => expect(result.current.phase).toBe('listening'))
    expect(harness.speakMessage).not.toHaveBeenCalled()
    expect(harness.startRecording).toHaveBeenCalledTimes(2)
  })

  it('records a message while the agent works and sends it as busy', async () => {
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps({ status: 'busy' }),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('working'))
    expect(result.current.orbLabel).toBe('Add a message')

    act(() => result.current.tapOrb())
    await waitFor(() => expect(result.current.phase).toBe('recording'))
    expect(harness.ttsUnlock).toHaveBeenCalledTimes(2)
    expect(harness.startRecording).toHaveBeenCalledTimes(1)
    expect(result.current.label).toBe('Adding to queue')

    await endOfSpeech('pause', 'also check the tests')

    await waitFor(() => expect(result.current.phase).toBe('working'))
    expect(harness.sendTurn).toHaveBeenCalledWith('also check the tests', { busy: true })
  })

  it('pauses and resumes a reading that is held mid-reply', async () => {
    ttsValue.isPlaying = true
    const { result, rerender } = renderHook(
      (props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators),
      { initialProps: createProps() },
    )

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    await endOfSpeech('pause', 'hello there')
    await waitFor(() => expect(result.current.phase).toBe('working'))
    rerender(createProps({ messages: [assistantMessage('msg_1', 'Done')] }))
    await waitFor(() => expect(result.current.phase).toBe('speaking'))

    act(() => result.current.pause())

    expect(harness.ttsPause).toHaveBeenCalledTimes(1)
    expect(result.current.phase).toBe('paused')
    expect(result.current.hasHeldReading).toBe(true)
    expect(result.current.orbLabel).toBe('Continue reading')
    expect(result.current.hint).toBe('Tap to continue')

    ttsValue.isPaused = true
    act(() => result.current.resume())

    expect(harness.ttsResume).toHaveBeenCalledTimes(1)
    expect(result.current.phase).toBe('speaking')
    expect(result.current.hasHeldReading).toBe(false)
  })

  it('skips voice instruction sync until the session exists', async () => {
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps({ sessionID: 'new-session:local', sessionExists: false }),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))

    act(() => result.current.exit())

    expect(harness.listSessionInstructionKeys).not.toHaveBeenCalled()
    expect(harness.putSessionInstruction).not.toHaveBeenCalled()
    expect(harness.removeSessionInstruction).not.toHaveBeenCalled()
  })

  it('removes the session instruction on exit', async () => {
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))

    act(() => result.current.exit())

    expect(result.current.phase).toBe('off')
    expect(result.current.isActive).toBe(false)
    await waitFor(() =>
      expect(harness.removeSessionInstruction).toHaveBeenCalledWith(
        'ses_1',
        VOICE_MODE_INSTRUCTION_KEY,
        'local',
      ),
    )
  })

  it('hands the live transcript to the composer when editing in the text box', async () => {
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))

    updateStt({ transcript: 'edit this turn' })

    expect(result.current.liveTranscript).toBe('edit this turn')
    expect(result.current.canEditInTextBox).toBe(true)

    act(() => result.current.editInTextBox())

    await waitFor(() => expect(harness.onEditInTextBox).toHaveBeenCalledWith('edit this turn'))
    expect(result.current.phase).toBe('off')
  })

  it('ignores speech-to-text placeholders in the live transcript', async () => {
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))

    updateStt({ isRecording: true, interimTranscript: 'Recording...' })

    expect(result.current.liveTranscript).toBe('')
    expect(result.current.canEditInTextBox).toBe(false)
  })

  it('keeps an external-provider dictation open past the no-speech timeout', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))

    updateStt({ isExternalProvider: true, isRecording: true, interimTranscript: 'Recording...' })

    act(() => {
      vi.advanceTimersByTime(VOICE_NO_SPEECH_TIMEOUT_MS + 2_000)
    })

    expect(harness.abortRecording).not.toHaveBeenCalled()
    expect(result.current.phase).toBe('listening')
    expect(result.current.label).toBe('Listening')
  })

  it('keeps an external-provider capture running when the session starts a turn', async () => {
    const { result, rerender } = renderHook(
      (props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators),
      { initialProps: createProps() },
    )

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))

    updateStt({ isExternalProvider: true, isRecording: true, interimTranscript: 'Recording...' })
    rerender(createProps({ status: 'busy' }))

    expect(harness.abortRecording).not.toHaveBeenCalled()
    expect(result.current.phase).toBe('listening')
    expect(result.current.label).toBe('Listening')
  })

  it('pauses when the browser provider captures no speech for the timeout', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))

    updateStt({ isRecording: true })

    act(() => {
      vi.advanceTimersByTime(VOICE_NO_SPEECH_TIMEOUT_MS)
    })

    expect(harness.abortRecording).toHaveBeenCalled()
    expect(result.current.phase).toBe('paused')
    expect(result.current.label).toBe("Didn't catch that")
  })

  it('pauses without a message when the turn produces no speech', async () => {
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))

    await endOfSpeech('no-speech', '')

    expect(harness.abortRecording).toHaveBeenCalled()
    expect(harness.sendTurn).not.toHaveBeenCalled()
    expect(result.current.phase).toBe('paused')
    expect(result.current.label).toBe("Didn't catch that")
    expect(result.current.hint).toBe('Tap to talk')
    expect(result.current.orbLabel).toBe('Resume voice conversation')
  })

  it('keeps listening and restarts capture when a tap captures nothing', async () => {
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    expect(harness.startRecording).toHaveBeenCalledTimes(1)

    act(() => result.current.tapOrb())

    await waitFor(() => expect(harness.startRecording).toHaveBeenCalledTimes(2))
    expect(result.current.phase).toBe('listening')
    expect(result.current.label).toBe('Listening')
    expect(result.current.notice).toBe("Didn't hear anything, still listening")
    expect(harness.sendTurn).not.toHaveBeenCalled()
  })

  it('clears the empty-tap notice once speech arrives', async () => {
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))

    act(() => result.current.tapOrb())
    await waitFor(() =>
      expect(result.current.notice).toBe("Didn't hear anything, still listening"),
    )

    updateStt({ interimTranscript: 'hello' })

    await waitFor(() => expect(result.current.notice).toBeNull())
  })

  it('keeps working with a notice when a queue tap captures nothing', async () => {
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps({ status: 'busy' }),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('working'))

    act(() => result.current.tapOrb())
    await waitFor(() => expect(result.current.phase).toBe('recording'))

    act(() => result.current.tapOrb())

    await waitFor(() => expect(result.current.phase).toBe('working'))
    expect(result.current.notice).toBe("Didn't hear anything")
    expect(harness.sendTurn).not.toHaveBeenCalled()
  })

  it('pauses with a microphone label and the reason when capture cannot start', async () => {
    harness.startRecording.mockResolvedValue(false)
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())

    await waitFor(() => expect(result.current.phase).toBe('paused'))
    expect(result.current.label).toBe('Microphone problem')
    expect(result.current.notice).toBe('Speech recognition failed')
    expect(result.current.hint).toBe('Allow microphone access, then tap to retry')
  })

  it('shows the specific microphone failure in the notice and how to fix it', async () => {
    harness.startRecording.mockResolvedValue(false)
    updateStt({ error: 'Microphone access denied. Please allow microphone permissions.' })
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())

    await waitFor(() => expect(result.current.phase).toBe('paused'))
    expect(result.current.label).toBe('Microphone problem')
    expect(result.current.notice).toBe(
      'Microphone access denied. Please allow microphone permissions.',
    )
    expect(result.current.hint).toBe('Allow microphone access, then tap to retry')
  })

  it('keeps the failed text and resends it from the orb', async () => {
    harness.sendTurn.mockRejectedValueOnce(new Error('network down'))
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    await endOfSpeech('pause', 'hello there')

    await waitFor(() => expect(result.current.phase).toBe('paused'))
    expect(result.current.label).toBe("Couldn't send your message")
    expect(result.current.notice).toBe("Couldn't send: network down")
    expect(result.current.hint).toBe('Tap to resend')
    expect(result.current.orbLabel).toBe('Resend message')
    expect(result.current.canEditInTextBox).toBe(true)

    act(() => result.current.tapOrb())

    await waitFor(() => expect(result.current.phase).toBe('working'))
    expect(harness.sendTurn).toHaveBeenCalledTimes(2)
    expect(harness.sendTurn).toHaveBeenLastCalledWith('hello there', { busy: false })
    expect(result.current.notice).toBeNull()
    expect(result.current.canEditInTextBox).toBe(false)
  })

  it('resends the failed text from the resume control', async () => {
    harness.sendTurn.mockRejectedValueOnce(new Error('network down'))
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    await endOfSpeech('pause', 'hello there')
    await waitFor(() => expect(result.current.phase).toBe('paused'))

    act(() => result.current.resume())

    await waitFor(() => expect(harness.sendTurn).toHaveBeenCalledTimes(2))
    expect(harness.sendTurn).toHaveBeenLastCalledWith('hello there', { busy: false })
    await waitFor(() => expect(result.current.phase).toBe('working'))
  })

  it('moves the failed text into the composer instead of resuming', async () => {
    harness.sendTurn.mockRejectedValueOnce(new Error('network down'))
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    await endOfSpeech('pause', 'hello there')
    await waitFor(() => expect(result.current.phase).toBe('paused'))

    act(() => result.current.editInTextBox())

    expect(harness.onEditInTextBox).toHaveBeenCalledWith('hello there')
    expect(result.current.phase).toBe('off')
  })

  it('reports that the microphone is starting until capture begins', async () => {
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))

    updateStt({ isStarting: true })

    expect(result.current.label).toBe('Starting…')
    expect(result.current.hint).toBe('')

    updateStt({ isStarting: false, isRecording: true })

    expect(result.current.label).toBe('Listening')
    expect(result.current.hint).toBe('Tap to send')
  })

  it('keeps listening and restarts capture when a transcription fails', async () => {
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    expect(harness.startRecording).toHaveBeenCalledTimes(1)

    updateStt({ isRecording: true })
    updateStt({ isError: true, error: 'STT API returned invalid response' })

    await waitFor(() => expect(harness.startRecording).toHaveBeenCalledTimes(2))
    expect(harness.abortRecording).toHaveBeenCalledTimes(1)
    expect(result.current.phase).toBe('listening')
    expect(result.current.label).toBe('Listening')
    expect(result.current.notice).toBe(
      "Couldn't transcribe that: STT API returned invalid response. Still listening",
    )
    expect(harness.sendTurn).not.toHaveBeenCalled()
  })

  it('pauses after three transcription failures in a row', async () => {
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))

    updateStt({ isError: true, error: 'STT API returned invalid response' })
    await waitFor(() => expect(harness.startRecording).toHaveBeenCalledTimes(2))
    updateStt({ isError: false, error: null })

    updateStt({ isError: true, error: 'STT API returned invalid response' })
    await waitFor(() => expect(harness.startRecording).toHaveBeenCalledTimes(3))
    updateStt({ isError: false, error: null })

    updateStt({ isError: true, error: 'STT API returned invalid response' })

    await waitFor(() => expect(result.current.phase).toBe('paused'))
    expect(result.current.label).toBe("Transcription isn't working")
    expect(result.current.hint).toBe('Tap to try again')
    expect(result.current.notice).toBe('STT API returned invalid response')
    expect(harness.startRecording).toHaveBeenCalledTimes(3)
  })

  it('resets the transcription failure streak after a sent message', async () => {
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps({ status: 'busy' }),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('working'))

    act(() => result.current.tapOrb())
    await waitFor(() => expect(result.current.phase).toBe('recording'))
    updateStt({ isError: true, error: 'first failure' })
    await waitFor(() => expect(result.current.phase).toBe('working'))
    updateStt({ isError: false, error: null })

    act(() => result.current.tapOrb())
    await waitFor(() => expect(result.current.phase).toBe('recording'))
    updateStt({ isError: true, error: 'second failure' })
    await waitFor(() => expect(result.current.phase).toBe('working'))
    updateStt({ isError: false, error: null })

    act(() => result.current.tapOrb())
    await waitFor(() => expect(result.current.phase).toBe('recording'))
    await endOfSpeech('pause', 'hello there')
    await waitFor(() =>
      expect(harness.sendTurn).toHaveBeenCalledWith('hello there', { busy: true }),
    )

    for (const error of ['third failure', 'fourth failure']) {
      act(() => result.current.tapOrb())
      await waitFor(() => expect(result.current.phase).toBe('recording'))
      updateStt({ isError: true, error })
      await waitFor(() => expect(result.current.phase).toBe('working'))
      updateStt({ isError: false, error: null })
    }

    expect(result.current.phase).toBe('working')
    expect(harness.sendTurn).toHaveBeenCalledTimes(1)
  })

  it('restarts capture once when a transcription fails while a turn is finishing', async () => {
    const { result } = renderHook((props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators), {
      initialProps: createProps(),
    })

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    expect(harness.startRecording).toHaveBeenCalledTimes(1)

    updateStt({ isRecording: true })
    act(() => result.current.tapOrb())
    updateStt({ isError: true, error: 'STT API returned invalid response' })

    expect(harness.startRecording).toHaveBeenCalledTimes(1)

    updateStt({ isRecording: false, isProcessing: false, isError: true })

    await waitFor(() => expect(harness.startRecording).toHaveBeenCalledTimes(2))
    expect(result.current.phase).toBe('listening')
    expect(result.current.notice).toBe(
      "Couldn't transcribe that: STT API returned invalid response. Still listening",
    )
    expect(harness.sendTurn).not.toHaveBeenCalled()
    expect(harness.startRecording).toHaveBeenCalledTimes(2)
  })

  it('pauses instead of finishing the turn when reading the reply fails', async () => {
    const { result, rerender } = renderHook(
      (props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators),
      { initialProps: createProps() },
    )

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    await endOfSpeech('pause', 'hello there')
    await waitFor(() => expect(result.current.phase).toBe('working'))

    rerender(createProps({ messages: [assistantMessage('msg_1', 'Done')] }))
    await waitFor(() => expect(result.current.phase).toBe('speaking'))

    act(() => speechEndHandler(0)('error', 'Audio playback was blocked by the browser'))

    expect(result.current.phase).toBe('paused')
    expect(result.current.label).toBe("Couldn't read the reply")
    expect(result.current.notice).toBe(
      'Reading the reply failed: Audio playback was blocked by the browser',
    )
    expect(result.current.hint).toBe('Tap to retry')
    expect(harness.startRecording).toHaveBeenCalledTimes(1)
  })

  it('keeps the failure label plain when the player reports no detail', async () => {
    const { result, rerender } = renderHook(
      (props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators),
      { initialProps: createProps() },
    )

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    await endOfSpeech('pause', 'hello there')
    await waitFor(() => expect(result.current.phase).toBe('working'))

    rerender(createProps({ messages: [assistantMessage('msg_1', 'Done')] }))
    await waitFor(() => expect(result.current.phase).toBe('speaking'))

    act(() => speechEndHandler(0)('error'))

    expect(result.current.phase).toBe('paused')
    expect(result.current.label).toBe("Couldn't read the reply")
    expect(result.current.notice).toBe('Reading the reply failed')
  })

  it('marks replies as heard without speaking when read-back is turned off', async () => {
    useVoiceConversationStore.setState({ readRepliesAloud: false })
    const { result, rerender } = renderHook(
      (props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators),
      { initialProps: createProps() },
    )

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    await endOfSpeech('pause', 'hello there')
    await waitFor(() => expect(result.current.phase).toBe('working'))

    rerender(createProps({ messages: [assistantMessage('msg_1', 'Done')] }))

    await waitFor(() => expect(result.current.phase).toBe('listening'))
    expect(harness.speakMessage).not.toHaveBeenCalled()
    expect(result.current.readRepliesAloud).toBe(false)
    expect(harness.startRecording).toHaveBeenCalledTimes(2)
  })

  it('stops reading and listens again when read-back is turned off mid-reply', async () => {
    const { result, rerender } = renderHook(
      (props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators),
      { initialProps: createProps() },
    )

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    await endOfSpeech('pause', 'hello there')
    await waitFor(() => expect(result.current.phase).toBe('working'))

    rerender(createProps({ messages: [assistantMessage('msg_1', 'Done')] }))
    await waitFor(() => expect(result.current.phase).toBe('speaking'))

    act(() => result.current.toggleReadRepliesAloud())

    expect(harness.ttsStop).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    expect(result.current.readRepliesAloud).toBe(false)
    expect(harness.startRecording).toHaveBeenCalledTimes(2)
  })

  it('keeps waiting for a busy agent when read-back is turned off mid-reply', async () => {
    const { result, rerender } = renderHook(
      (props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators),
      { initialProps: createProps() },
    )

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    await endOfSpeech('pause', 'hello there')
    await waitFor(() => expect(result.current.phase).toBe('working'))

    rerender(createProps({ status: 'busy', messages: [assistantMessage('msg_1', 'Working on it')] }))
    await waitFor(() => expect(result.current.phase).toBe('speaking'))

    act(() => result.current.toggleReadRepliesAloud())

    expect(harness.ttsStop).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(result.current.phase).toBe('working'))

    rerender(createProps({ status: 'idle', messages: [assistantMessage('msg_1', 'Working on it'), assistantMessage('msg_2', 'Done')] }))
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    expect(harness.speakMessage).toHaveBeenCalledTimes(1)
  })

  it('tracks active voice conversation count while running and releases it on stop or unmount', async () => {
    const { result, unmount } = renderHook(
      (props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators),
      { initialProps: createProps() },
    )

    expect(useVoiceConversationStore.getState().activeVoiceCount).toBe(0)

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    expect(useVoiceConversationStore.getState().activeVoiceCount).toBe(1)

    act(() => result.current.exit())
    expect(result.current.phase).toBe('off')
    expect(useVoiceConversationStore.getState().activeVoiceCount).toBe(0)

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    expect(useVoiceConversationStore.getState().activeVoiceCount).toBe(1)

    unmount()
    expect(useVoiceConversationStore.getState().activeVoiceCount).toBe(0)
  })

  it('marks a reply with nothing to read as heard and listens again', async () => {
    const { result, rerender } = renderHook(
      (props: UseVoiceConversationInput) => useVoiceConversation(props, collaborators),
      { initialProps: createProps() },
    )

    act(() => result.current.start())
    await waitFor(() => expect(result.current.phase).toBe('listening'))
    await endOfSpeech('pause', 'hello there')
    await waitFor(() => expect(result.current.phase).toBe('working'))

    rerender(createProps({ messages: [assistantMessage('msg_1', '```ts\nconst answer = 42\n```')] }))

    await waitFor(() => expect(result.current.phase).toBe('listening'))
    expect(harness.speakMessage).not.toHaveBeenCalled()
    expect(harness.startRecording).toHaveBeenCalledTimes(2)
  })
})
