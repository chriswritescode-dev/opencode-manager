import { act, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_STT_CONFIG } from '@/api/types/settings'
import { getWebSpeechRecognizer } from '@/lib/webSpeechRecognizer'
import { installAudioRecorder, installSpeechRecognition } from '@/test/browserFakes'
import { makeSettingsResponse, makeUserPreferences } from '@/test/fixtures/api'
import { createTestQueryClient, renderHookWithProviders } from '@/test/render'
import type { FetchRouteResult } from '@/test/fetchFake'
import { sanitizeExternalSttTranscript, useSTT } from './useSTT'

const recognition = installSpeechRecognition()
const RecognitionClass = window.SpeechRecognition

const sttPreferences = (provider: 'external' | 'builtin') => makeUserPreferences({
  stt: {
    ...DEFAULT_STT_CONFIG,
    enabled: true,
    provider,
    endpoint: 'https://api.openai.com',
    apiKey: 'test-key',
    model: 'whisper-1',
  },
})

function renderStt(provider: 'external' | 'builtin', extraRoutes: Array<{
  method: 'POST'
  path: string
  respond: () => FetchRouteResult | Promise<FetchRouteResult>
}> = []) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(['settings', 'default'], makeSettingsResponse({ preferences: sttPreferences(provider) }))
  return renderHookWithProviders(() => useSTT(), {
    auth: false,
    theme: false,
    tts: false,
    toaster: false,
    queryClient,
    fetchRoutes: [
      ...extraRoutes,
      { method: 'GET', path: '/api/settings', respond: () => ({ json: makeSettingsResponse({ preferences: sttPreferences(provider) }) }) },
      { method: 'POST', path: '/api/stt/transcribe', respond: () => ({ json: { text: 'hello world' } }) },
    ],
  })
}

function deferredTranscription() {
  let resolve: (result: FetchRouteResult) => void = () => undefined
  let reject: (cause: Error) => void = () => undefined
  const promise = new Promise<FetchRouteResult>((resolveResult, rejectResult) => {
    resolve = resolveResult
    reject = rejectResult
  })
  return { promise, resolve, reject }
}

function waitForMs(ms: number) {
  return act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

function queuedTranscriptions() {
  const pending: Array<ReturnType<typeof deferredTranscription>> = []
  const respond = () => {
    const next = deferredTranscription()
    pending.push(next)
    return next.promise
  }
  return { pending, respond }
}

function speechRecognitionStart(instance: { start: ReturnType<typeof vi.fn> }) {
  instance.start = vi.fn()
}

function autoStartRecognition(instance: { start: ReturnType<typeof vi.fn>, onstart: ((event: Event) => void) | null }) {
  instance.start = vi.fn(() => {
    setTimeout(() => instance.onstart?.(new Event('start')), 0)
  })
}

const originalBlobArrayBuffer = Blob.prototype.arrayBuffer

function installLiveAudioContext(amplitude: () => number) {
  const contexts: Array<{ close: () => Promise<void> }> = []

  class FakeAudioContext {
    close = vi.fn(async () => undefined)

    decodeAudioData = vi.fn(async () => ({
      numberOfChannels: 1,
      getChannelData: () => new Float32Array([0.5, 0.5, 0.5, 0.5]),
    }))

    createMediaStreamSource = vi.fn(() => ({
      connect: vi.fn<(destination: AudioNode) => void>(),
      disconnect: vi.fn<() => void>(),
    }))

    createAnalyser = vi.fn(() => ({
      fftSize: 0,
      connect: vi.fn<(destination: AudioNode) => void>(),
      disconnect: vi.fn<() => void>(),
      getFloatTimeDomainData: vi.fn<(samples: Float32Array) => void>((samples) => {
        samples.fill(amplitude())
      }),
      getByteTimeDomainData: vi.fn<(samples: Uint8Array) => void>((samples) => {
        samples.fill(128 + Math.round(amplitude() * 127))
      }),
    }))

    constructor() {
      contexts.push(this)
    }
  }

  Object.defineProperty(Blob.prototype, 'arrayBuffer', {
    value: vi.fn(async () => new ArrayBuffer(8)),
    configurable: true,
    writable: true,
  })
  vi.stubGlobal('AudioContext', FakeAudioContext)
  return contexts
}

afterEach(() => {
  Object.defineProperty(Blob.prototype, 'arrayBuffer', {
    value: originalBlobArrayBuffer,
    configurable: true,
    writable: true,
  })
})

beforeEach(() => {
  getWebSpeechRecognizer().abort()
  vi.clearAllMocks()
  vi.stubGlobal('SpeechRecognition', RecognitionClass)
  vi.stubGlobal('webkitSpeechRecognition', RecognitionClass)
  const instance = recognition.instances[0]
  if (instance) autoStartRecognition(instance)
})

describe('useSTT external provider lifecycle', () => {
  it('returns false when the external provider is not supported', async () => {
    const { result } = renderStt('external')

    let started = true
    await act(async () => {
      started = await result.current.startRecording()
    })

    expect(started).toBe(false)
    expect(result.current.isError).toBe(true)
    expect(result.current.error).toBe('Speech recognition is not supported in this browser')
  })

  it('does not start capturing until startRecording is called', async () => {
    const recorder = installAudioRecorder()
    const { result } = renderStt('external')

    expect(recorder.getUserMedia).not.toHaveBeenCalled()

    await act(async () => {
      await result.current.startRecording()
    })

    expect(recorder.getUserMedia).toHaveBeenCalledTimes(1)
    expect(result.current.isRecording).toBe(true)
  })

  it('enables endpointing for the external provider when requested', async () => {
    installAudioRecorder()
    const { result } = renderStt('external')
    const onEndOfSpeech = vi.fn()

    let started = false
    await act(async () => {
      started = await result.current.startRecording({
        endpointing: { pauseMs: 800, noSpeechTimeoutMs: 5000 },
        onEndOfSpeech,
      })
    })

    expect(started).toBe(true)
    expect(result.current.isEndpointing).toBe(true)
    expect(recognition.instances[0]?.start).not.toHaveBeenCalled()
    expect(onEndOfSpeech).not.toHaveBeenCalled()
  })

  it('auto-sends with the transcript after a pause with the external provider', async () => {
    installAudioRecorder()
    const speechStartedAt = Date.now()
    installLiveAudioContext(() => (Date.now() - speechStartedAt < 600 ? 0.2 : 0))
    const { result, fetchFake } = renderStt('external')
    const onEndOfSpeech = vi.fn()

    await act(async () => {
      await result.current.startRecording({
        endpointing: { pauseMs: 200, noSpeechTimeoutMs: 5000 },
        onEndOfSpeech,
      })
    })

    await waitFor(() => expect(onEndOfSpeech).toHaveBeenCalledWith('pause', 'hello world'), { timeout: 5000 })
    await waitFor(() => expect(result.current.transcript).toBe('hello world'))
    await waitFor(() => expect(result.current.isEndpointing).toBe(false))

    expect(onEndOfSpeech).toHaveBeenCalledTimes(1)
    expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(1)
    expect(result.current.isError).toBe(false)
  })

  it('reports no-speech without transcribing after the external provider hears nothing', async () => {
    installAudioRecorder()
    installLiveAudioContext(() => 0)
    const { result, fetchFake } = renderStt('external')
    const onEndOfSpeech = vi.fn()

    await act(async () => {
      await result.current.startRecording({
        endpointing: { pauseMs: 200, noSpeechTimeoutMs: 200 },
        onEndOfSpeech,
      })
    })

    await waitFor(() => expect(onEndOfSpeech).toHaveBeenCalledWith('no-speech', ''), { timeout: 5000 })
    await waitFor(() => expect(result.current.isEndpointing).toBe(false))

    expect(onEndOfSpeech).toHaveBeenCalledTimes(1)
    expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(0)
    expect(result.current.transcript).toBe('')
    expect(result.current.isError).toBe(false)
  })

  it('reports no-speech without transcribing during steady ambient room noise', async () => {
    installAudioRecorder()
    installLiveAudioContext(() => 0.02)
    const { result, fetchFake } = renderStt('external')
    const onEndOfSpeech = vi.fn()

    await act(async () => {
      await result.current.startRecording({
        endpointing: { pauseMs: 200, noSpeechTimeoutMs: 300 },
        onEndOfSpeech,
      })
    })

    await waitFor(() => expect(onEndOfSpeech).toHaveBeenCalledWith('no-speech', ''), { timeout: 5000 })
    await waitFor(() => expect(result.current.isEndpointing).toBe(false))

    expect(onEndOfSpeech).toHaveBeenCalledTimes(1)
    expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(0)
    expect(result.current.transcript).toBe('')
    expect(result.current.isError).toBe(false)
  })

  it('does not report end of speech on a manual stop with the external provider', async () => {
    const recorder = installAudioRecorder()
    installLiveAudioContext(() => 0.2)
    const { result } = renderStt('external')
    const onEndOfSpeech = vi.fn()

    await act(async () => {
      await result.current.startRecording({
        endpointing: { pauseMs: 5000, noSpeechTimeoutMs: 20000 },
        onEndOfSpeech,
      })
    })

    act(() => {
      result.current.stopRecording()
    })

    await waitFor(() => expect(result.current.transcript).toBe('hello world'))
    expect(recorder.instances[0].stop).toHaveBeenCalledTimes(1)
    expect(onEndOfSpeech).not.toHaveBeenCalled()
  })

  it('does not report end of speech on abort with the external provider', async () => {
    installAudioRecorder()
    installLiveAudioContext(() => 0.2)
    const { result, fetchFake } = renderStt('external')
    const onEndOfSpeech = vi.fn()

    await act(async () => {
      await result.current.startRecording({
        endpointing: { pauseMs: 5000, noSpeechTimeoutMs: 20000 },
        onEndOfSpeech,
      })
    })

    act(() => {
      result.current.abortRecording()
    })

    expect(onEndOfSpeech).not.toHaveBeenCalled()
    expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(0)
  })

  it('clears processing without an error when stopping a silent recording', async () => {
    const recorder = installAudioRecorder()
    const { result } = renderStt('external')

    await act(async () => {
      await result.current.startRecording()
    })

    const mediaRecorder = recorder.instances[0]
    mediaRecorder.stop = vi.fn(() => {
      mediaRecorder.ondataavailable?.({ data: new Blob([], { type: 'audio/webm' }) })
      mediaRecorder.onstop?.()
    })

    act(() => {
      result.current.stopRecording()
    })

    expect(result.current.isProcessing).toBe(false)
    expect(result.current.isRecording).toBe(false)
    expect(result.current.isError).toBe(false)
    expect(result.current.error).toBeNull()
  })

  it('ignores stopRecording when the recorder is no longer recording', async () => {
    const recorder = installAudioRecorder()
    const { result } = renderStt('external')

    await act(async () => {
      await result.current.startRecording()
    })

    await act(async () => {
      result.current.stopRecording()
    })
    act(() => {
      result.current.stopRecording()
    })

    expect(recorder.instances[0].stop).toHaveBeenCalledTimes(1)
    expect(result.current.isProcessing).toBe(false)
  })

  it('releases the microphone stream on unmount', async () => {
    const recorder = installAudioRecorder()
    const stopTrack = vi.fn()
    recorder.getUserMedia.mockImplementation(async () => ({ getTracks: () => [{ stop: stopTrack }] }))
    const { result, unmount, fetchFake } = renderStt('external')

    await act(async () => {
      await result.current.startRecording()
    })

    unmount()

    expect(stopTrack).toHaveBeenCalledTimes(1)
    expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(0)
  })

  it('successfully transcribes recorded audio', async () => {
    const recorder = installAudioRecorder()
    const { result, fetchFake } = renderStt('external')

    await act(async () => {
      await result.current.startRecording()
    })

    act(() => {
      recorder.instances[0].ondataavailable?.({ data: new Blob(['audio'], { type: 'audio/webm' }) })
      recorder.instances[0].onstop?.()
    })

    expect(result.current.isProcessing).toBe(true)
    await waitFor(() => expect(result.current.transcript).toBe('hello world'))
    expect(result.current.interimTranscript).toBe('')
    expect(result.current.isProcessing).toBe(false)
    expect(result.current.state).toBe('idle')
    expect(fetchFake.findFormData()?.get('audio')).toBeInstanceOf(Blob)
  })

  it('does not show an error when transcription is canceled', async () => {
    const recorder = installAudioRecorder()
    const transcription = deferredTranscription()
    const { result } = renderStt('external', [
      { method: 'POST', path: '/api/stt/transcribe', respond: () => transcription.promise },
    ])

    await act(async () => {
      await result.current.startRecording()
    })

    act(() => {
      recorder.instances[0].ondataavailable?.({ data: new Blob(['audio'], { type: 'audio/webm' }) })
      recorder.instances[0].onstop?.()
    })

    expect(result.current.isProcessing).toBe(true)

    act(() => {
      result.current.abortRecording()
    })

    await act(async () => {
      const abortError = new Error('canceled')
      abortError.name = 'AbortError'
      transcription.reject(abortError)
      await Promise.resolve()
    })

    await waitFor(() => expect(result.current.isProcessing).toBe(false))
    expect(result.current.isError).toBe(false)
    expect(result.current.error).toBeNull()
    expect(result.current.state).toBe('idle')
  })
})

describe('sanitizeExternalSttTranscript', () => {
  it('returns an empty string for empty and whitespace-only responses', () => {
    expect(sanitizeExternalSttTranscript('')).toBe('')
    expect(sanitizeExternalSttTranscript('   ')).toBe('')
    expect(sanitizeExternalSttTranscript('\n\t')).toBe('')
  })

  it('drops Whisper non-speech tags', () => {
    expect(sanitizeExternalSttTranscript('[BLANK_AUDIO]')).toBe('')
    expect(sanitizeExternalSttTranscript('(silence)')).toBe('')
    expect(sanitizeExternalSttTranscript('[Music]')).toBe('')
    expect(sanitizeExternalSttTranscript('[background_noise]')).toBe('')
    expect(sanitizeExternalSttTranscript('♪ ♪')).toBe('')
  })

  it('drops punctuation-only responses', () => {
    expect(sanitizeExternalSttTranscript('...')).toBe('')
    expect(sanitizeExternalSttTranscript('.')).toBe('')
    expect(sanitizeExternalSttTranscript('??')).toBe('')
    expect(sanitizeExternalSttTranscript('—')).toBe('')
  })

  it('preserves genuine short responses', () => {
    expect(sanitizeExternalSttTranscript('Thank you')).toBe('Thank you')
    expect(sanitizeExternalSttTranscript('  Yes.  ')).toBe('Yes.')
    expect(sanitizeExternalSttTranscript('Okay')).toBe('Okay')
    expect(sanitizeExternalSttTranscript('Bye')).toBe('Bye')
    expect(sanitizeExternalSttTranscript('123')).toBe('123')
  })

  it('preserves text that only partly contains non-speech markers', () => {
    expect(sanitizeExternalSttTranscript('Okay [laughter]')).toBe('Okay [laughter]')
    expect(sanitizeExternalSttTranscript('[Music] play that song')).toBe('[Music] play that song')
  })
})

describe('useSTT external provider transcription sanitizing', () => {
  it('does not append or auto-submit an empty transcription in endpointed mode', async () => {
    installAudioRecorder()
    const speechStartedAt = Date.now()
    installLiveAudioContext(() => (Date.now() - speechStartedAt < 600 ? 0.2 : 0))
    const { result } = renderStt('external', [
      { method: 'POST', path: '/api/stt/transcribe', respond: () => ({ json: { text: '' } }) },
    ])
    const onEndOfSpeech = vi.fn()

    await act(async () => {
      await result.current.startRecording({
        endpointing: { pauseMs: 200, noSpeechTimeoutMs: 5000 },
        onEndOfSpeech,
      })
    })

    await waitFor(() => expect(onEndOfSpeech).toHaveBeenCalledWith('pause', ''), { timeout: 5000 })
    await waitFor(() => expect(result.current.isEndpointing).toBe(false))

    expect(onEndOfSpeech).toHaveBeenCalledTimes(1)
    expect(result.current.transcript).toBe('')
    expect(result.current.isError).toBe(false)
    expect(result.current.error).toBeNull()
  })

  it('does not append an empty transcription outside endpointing', async () => {
    const recorder = installAudioRecorder()
    const { result, fetchFake } = renderStt('external', [
      { method: 'POST', path: '/api/stt/transcribe', respond: () => ({ json: { text: '' } }) },
    ])

    await act(async () => {
      await result.current.startRecording()
    })

    act(() => {
      recorder.instances[0].ondataavailable?.({ data: new Blob(['audio'], { type: 'audio/webm' }) })
      recorder.instances[0].onstop?.()
    })

    await waitFor(() => expect(result.current.isProcessing).toBe(false))
    expect(result.current.transcript).toBe('')
    expect(result.current.interimTranscript).toBe('')
    expect(result.current.isError).toBe(false)
    expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(1)
  })

  it.each(['[BLANK_AUDIO]', '(silence)', '[Music]', '...'])(
    'sanitizes the non-speech response %s in endpointed mode',
    async (text) => {
      installAudioRecorder()
      const speechStartedAt = Date.now()
      installLiveAudioContext(() => (Date.now() - speechStartedAt < 600 ? 0.2 : 0))
      const { result } = renderStt('external', [
        { method: 'POST', path: '/api/stt/transcribe', respond: () => ({ json: { text } }) },
      ])
      const onEndOfSpeech = vi.fn()

      await act(async () => {
        await result.current.startRecording({
          endpointing: { pauseMs: 200, noSpeechTimeoutMs: 5000 },
          onEndOfSpeech,
        })
      })

      await waitFor(() => expect(onEndOfSpeech).toHaveBeenCalledWith('pause', ''), { timeout: 5000 })
      await waitFor(() => expect(result.current.isEndpointing).toBe(false))

      expect(onEndOfSpeech).toHaveBeenCalledTimes(1)
      expect(result.current.transcript).toBe('')
      expect(result.current.isError).toBe(false)
    },
  )

  it.each(['Yes.', 'Thank you', '123'])(
    'preserves the genuine short response %s in endpointed mode',
    async (text) => {
      installAudioRecorder()
      const speechStartedAt = Date.now()
      installLiveAudioContext(() => (Date.now() - speechStartedAt < 600 ? 0.2 : 0))
      const { result } = renderStt('external', [
        { method: 'POST', path: '/api/stt/transcribe', respond: () => ({ json: { text } }) },
      ])
      const onEndOfSpeech = vi.fn()

      await act(async () => {
        await result.current.startRecording({
          endpointing: { pauseMs: 200, noSpeechTimeoutMs: 5000 },
          onEndOfSpeech,
        })
      })

      await waitFor(() => expect(onEndOfSpeech).toHaveBeenCalledWith('pause', text), { timeout: 5000 })
      await waitFor(() => expect(result.current.transcript).toBe(text))

      expect(onEndOfSpeech).toHaveBeenCalledTimes(1)
      expect(result.current.isError).toBe(false)
    },
  )
})

describe('useSTT builtin provider lifecycle', () => {
  it('starts recognition with the configured language and interim results, without endpointing', async () => {
    const { result } = renderStt('builtin')

    await act(async () => {
      await result.current.startRecording()
    })

    const instance = recognition.instances[0]
    expect(instance.lang).toBe('en-US')
    expect(instance.interimResults).toBe(true)
    expect(instance.maxAlternatives).toBe(1)
    expect(result.current.isEndpointing).toBe(false)
  })

  it('reports starting until the recognizer reports that capture began', async () => {
    const { result } = renderStt('builtin')
    const instance = recognition.instances[0]
    speechRecognitionStart(instance)

    let startPromise: Promise<boolean> | undefined
    act(() => {
      startPromise = result.current.startRecording()
    })

    expect(result.current.isStarting).toBe(true)

    await act(async () => {
      instance.onstart?.(new Event('start'))
      await startPromise
    })

    expect(result.current.isStarting).toBe(false)
    expect(result.current.isRecording).toBe(true)
    expect(result.current.state).toBe('listening')
  })

  it('marks the capture as recording when the recognizer starts', async () => {
    const { result } = renderStt('builtin')

    await act(async () => {
      await result.current.startRecording()
    })

    act(() => {
      recognition.instances[0].onstart?.(new Event('start'))
    })

    expect(result.current.isRecording).toBe(true)
    expect(result.current.state).toBe('listening')
  })

  it('updates the interim transcript from interim results', async () => {
    const { result } = renderStt('builtin')

    await act(async () => {
      await result.current.startRecording()
    })

    act(() => {
      recognition.instances[0].onstart?.(new Event('start'))
    })
    act(() => {
      recognition.emitResult(recognition.instances[0], 'partial', false)
    })

    await waitFor(() => expect(result.current.interimTranscript).toBe('partial'))
  })

  it('appends the final transcript and keeps listening after a final result', async () => {
    const { result } = renderStt('builtin')

    await act(async () => {
      await result.current.startRecording()
    })

    act(() => {
      recognition.instances[0].onstart?.(new Event('start'))
    })
    act(() => {
      recognition.emitResult(recognition.instances[0], 'final', true)
    })

    expect(result.current.transcript).toBe('final')
    expect(result.current.isProcessing).toBe(false)
    expect(result.current.isRecording).toBe(true)
    expect(result.current.state).toBe('listening')
  })

  it('resets to idle when the recognizer ends', async () => {
    const { result } = renderStt('builtin')

    await act(async () => {
      await result.current.startRecording()
    })

    act(() => {
      recognition.instances[0].onend?.(new Event('end'))
    })

    expect(result.current.isRecording).toBe(false)
    expect(result.current.isProcessing).toBe(false)
    expect(result.current.state).toBe('idle')
  })

  it('aborts the recognizer and resets the transcript', async () => {
    const { result } = renderStt('builtin')

    await act(async () => {
      await result.current.startRecording()
    })

    act(() => {
      recognition.instances[0].onstart?.(new Event('start'))
    })
    act(() => {
      result.current.abortRecording()
    })

    expect(recognition.instances[0].abort).toHaveBeenCalledTimes(1)
    expect(result.current.transcript).toBe('')
    expect(result.current.interimTranscript).toBe('')
    expect(result.current.isRecording).toBe(false)
    expect(result.current.isProcessing).toBe(false)
    expect(result.current.state).toBe('idle')
  })

  it('applies endpointing and reports the pause endpoint with the final transcript', async () => {
    const { result } = renderStt('builtin')
    const instance = recognition.instances[0]
    speechRecognitionStart(instance)
    const onEndOfSpeech = vi.fn()

    vi.useFakeTimers()
    try {
      let startPromise: Promise<boolean> | undefined
      act(() => {
        startPromise = result.current.startRecording({
          endpointing: { pauseMs: 800, noSpeechTimeoutMs: 5000 },
          onEndOfSpeech,
        })
      })
      await act(async () => {
        instance.onstart?.(new Event('start'))
        await startPromise
      })

      expect(result.current.isEndpointing).toBe(true)

      act(() => {
        recognition.emitResult(instance, 'hello world', true)
      })
      act(() => {
        vi.advanceTimersByTime(800)
      })
      act(() => {
        instance.onend?.(new Event('end'))
      })

      expect(onEndOfSpeech).toHaveBeenCalledTimes(1)
      expect(onEndOfSpeech).toHaveBeenCalledWith('pause', 'hello world')
      expect(result.current.transcript).toBe('hello world')
      expect(result.current.isEndpointing).toBe(false)
      expect(result.current.isError).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports a no-speech endpoint without surfacing an error', async () => {
    const { result } = renderStt('builtin')
    const instance = recognition.instances[0]
    speechRecognitionStart(instance)
    const onEndOfSpeech = vi.fn()

    vi.useFakeTimers()
    try {
      let startPromise: Promise<boolean> | undefined
      act(() => {
        startPromise = result.current.startRecording({
          endpointing: { pauseMs: 800, noSpeechTimeoutMs: 1500 },
          onEndOfSpeech,
        })
      })
      await act(async () => {
        instance.onstart?.(new Event('start'))
        await startPromise
      })

      act(() => {
        vi.advanceTimersByTime(1500)
      })
      act(() => {
        instance.onend?.(new Event('end'))
      })

      expect(onEndOfSpeech).toHaveBeenCalledTimes(1)
      expect(onEndOfSpeech).toHaveBeenCalledWith('no-speech', '')
      expect(result.current.isError).toBe(false)
      expect(result.current.error).toBeNull()
      expect(result.current.transcript).toBe('')
      expect(result.current.isEndpointing).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not report end of speech for a manual stop or abort', async () => {
    const { result } = renderStt('builtin')
    const instance = recognition.instances[0]
    speechRecognitionStart(instance)
    const onEndOfSpeech = vi.fn()

    let startPromise: Promise<boolean> | undefined
    act(() => {
      startPromise = result.current.startRecording({
        endpointing: { pauseMs: 800, noSpeechTimeoutMs: 5000 },
        onEndOfSpeech,
      })
    })
    await act(async () => {
      instance.onstart?.(new Event('start'))
      await startPromise
    })

    act(() => {
      result.current.stopRecording()
      instance.onend?.(new Event('end'))
      result.current.abortRecording()
    })

    expect(onEndOfSpeech).not.toHaveBeenCalled()
    expect(result.current.isEndpointing).toBe(false)
  })
})

describe('useSTT external provider hold-and-stitch', () => {
  it('holds the first segment while the user keeps speaking, then stitches both segments', async () => {
    const recorder = installAudioRecorder()
    let amplitude = 0.2
    installLiveAudioContext(() => amplitude)
    const { pending, respond } = queuedTranscriptions()
    const { result, fetchFake } = renderStt('external', [
      { method: 'POST', path: '/api/stt/transcribe', respond },
    ])
    const onEndOfSpeech = vi.fn()

    await act(async () => {
      await result.current.startRecording({
        endpointing: { pauseMs: 200, noSpeechTimeoutMs: 5000 },
        onEndOfSpeech,
      })
    })

    await waitForMs(700)
    amplitude = 0
    await waitFor(() => expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(1), { timeout: 5000 })
    expect(result.current.isProcessing).toBe(true)

    amplitude = 0.3
    await waitForMs(300)
    await act(async () => {
      pending[0].resolve({ json: { text: 'Check the auth file' } })
      await Promise.resolve()
    })
    await waitFor(() => expect(result.current.state).toBe('listening'))

    amplitude = 0
    await waitFor(() => expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(2), { timeout: 5000 })
    await act(async () => {
      pending[1].resolve({ json: { text: 'and run the tests' } })
      await Promise.resolve()
    })

    await waitFor(
      () => expect(onEndOfSpeech).toHaveBeenCalledWith('pause', 'Check the auth file and run the tests'),
      { timeout: 5000 },
    )
    expect(onEndOfSpeech).toHaveBeenCalledTimes(1)
    expect(recorder.getUserMedia).toHaveBeenCalledTimes(1)
    expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(2)
  })

  it('waits out a false click during continuation without uploading it', async () => {
    installAudioRecorder()
    let amplitude = 0.2
    installLiveAudioContext(() => amplitude)
    const { pending, respond } = queuedTranscriptions()
    const { result, fetchFake } = renderStt('external', [
      { method: 'POST', path: '/api/stt/transcribe', respond },
    ])
    const onEndOfSpeech = vi.fn()

    await act(async () => {
      await result.current.startRecording({
        endpointing: { pauseMs: 200, noSpeechTimeoutMs: 5000 },
        onEndOfSpeech,
      })
    })

    await waitForMs(700)
    amplitude = 0
    await waitFor(() => expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(1), { timeout: 5000 })

    amplitude = 0.3
    await waitForMs(120)
    amplitude = 0
    await waitForMs(200)

    await act(async () => {
      pending[0].resolve({ json: { text: 'Check the auth file' } })
      await Promise.resolve()
    })

    await waitFor(
      () => expect(onEndOfSpeech).toHaveBeenCalledWith('pause', 'Check the auth file'),
      { timeout: 5000 },
    )
    expect(onEndOfSpeech).toHaveBeenCalledTimes(1)
    expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(1)
  })

  it('stitches segments in spoken order when the second transcription resolves first', async () => {
    installAudioRecorder()
    let amplitude = 0.2
    installLiveAudioContext(() => amplitude)
    const { pending, respond } = queuedTranscriptions()
    const { result, fetchFake } = renderStt('external', [
      { method: 'POST', path: '/api/stt/transcribe', respond },
    ])
    const onEndOfSpeech = vi.fn()

    await act(async () => {
      await result.current.startRecording({
        endpointing: { pauseMs: 200, noSpeechTimeoutMs: 5000 },
        onEndOfSpeech,
      })
    })

    await waitForMs(700)
    amplitude = 0
    await waitFor(() => expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(1), { timeout: 5000 })

    amplitude = 0.3
    await waitForMs(300)
    amplitude = 0
    await waitFor(() => expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(2), { timeout: 5000 })

    await act(async () => {
      pending[1].resolve({ json: { text: 'second part' } })
      await Promise.resolve()
    })
    expect(onEndOfSpeech).not.toHaveBeenCalled()

    await act(async () => {
      pending[0].resolve({ json: { text: 'first part' } })
      await Promise.resolve()
    })

    await waitFor(() => expect(result.current.transcript).toBe('first part second part'), { timeout: 5000 })
    await waitFor(
      () => expect(onEndOfSpeech).toHaveBeenCalledWith('pause', 'first part second part'),
      { timeout: 5000 },
    )
    expect(onEndOfSpeech).toHaveBeenCalledTimes(1)
  })

  it('stitches both segments on a manual stop without reporting end of speech', async () => {
    const recorder = installAudioRecorder()
    let amplitude = 0.2
    installLiveAudioContext(() => amplitude)
    const { pending, respond } = queuedTranscriptions()
    const { result, fetchFake } = renderStt('external', [
      { method: 'POST', path: '/api/stt/transcribe', respond },
    ])
    const onEndOfSpeech = vi.fn()

    await act(async () => {
      await result.current.startRecording({
        endpointing: { pauseMs: 200, noSpeechTimeoutMs: 5000 },
        onEndOfSpeech,
      })
    })

    await waitForMs(700)
    amplitude = 0
    await waitFor(() => expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(1), { timeout: 5000 })

    amplitude = 0.3
    await waitForMs(300)

    act(() => {
      result.current.stopRecording()
    })

    await waitFor(() => expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(2), { timeout: 5000 })
    expect(recorder.instances[1].stop).toHaveBeenCalledTimes(1)

    await act(async () => {
      pending[0].resolve({ json: { text: 'first part' } })
      pending[1].resolve({ json: { text: 'second part' } })
      await Promise.resolve()
    })

    await waitFor(() => expect(result.current.transcript).toBe('first part second part'), { timeout: 5000 })
    await waitFor(() => expect(result.current.isProcessing).toBe(false))
    expect(onEndOfSpeech).not.toHaveBeenCalled()
  })

  it('cancels in-flight transcriptions and stops the mic on abort without end of speech', async () => {
    const recorder = installAudioRecorder()
    const stopTrack = vi.fn()
    recorder.getUserMedia.mockImplementation(async () => ({ getTracks: () => [{ stop: stopTrack }] }))
    let amplitude = 0.2
    installLiveAudioContext(() => amplitude)
    const { pending, respond } = queuedTranscriptions()
    const { result, fetchFake } = renderStt('external', [
      { method: 'POST', path: '/api/stt/transcribe', respond },
    ])
    const onEndOfSpeech = vi.fn()

    await act(async () => {
      await result.current.startRecording({
        endpointing: { pauseMs: 200, noSpeechTimeoutMs: 5000 },
        onEndOfSpeech,
      })
    })

    await waitForMs(700)
    amplitude = 0
    await waitFor(() => expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(1), { timeout: 5000 })

    amplitude = 0.3
    await waitForMs(300)

    act(() => {
      result.current.abortRecording()
    })

    const requestInit = fetchFake.fetch.mock.calls[0]?.[1]
    expect(requestInit?.signal?.aborted).toBe(true)
    expect(recorder.instances[1].stop).toHaveBeenCalledTimes(1)
    expect(stopTrack).toHaveBeenCalledTimes(1)

    await act(async () => {
      const cancelError = new Error('canceled')
      cancelError.name = 'AbortError'
      pending[0].reject(cancelError)
      await Promise.resolve()
    })

    await waitFor(() => expect(result.current.isProcessing).toBe(false))
    expect(onEndOfSpeech).not.toHaveBeenCalled()
    expect(result.current.isError).toBe(false)
    expect(result.current.error).toBeNull()
    expect(result.current.transcript).toBe('')
    expect(fetchFake.findRequests('POST', '/api/stt/transcribe')).toHaveLength(1)
  })
})
