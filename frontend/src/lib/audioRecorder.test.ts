import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Mock } from 'vitest'
import { waitFor } from '@testing-library/react'
import { AudioRecorder, type AudioContinuationState, type AudioRecorderState } from './audioRecorder'
import type { SttEndOfSpeechReason } from './webSpeechRecognizer'

class FakeMediaRecorder {
  static _instances: FakeMediaRecorder[] = []
  static _supportedTypes = new Set<string>([
    'audio/webm;codecs=opus',
    'audio/webm',
  ])

  static isTypeSupported(type: string): boolean {
    return FakeMediaRecorder._supportedTypes.has(type)
  }

  state: 'inactive' | 'recording' = 'inactive'
  stream: MockStream
  mimeType: string
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: ((event: Event) => void) | null = null

  constructor(stream: MockStream, options?: MediaRecorderOptions) {
    this.stream = stream
    this.mimeType = options?.mimeType ?? ''
    FakeMediaRecorder._instances.push(this)
  }

  start(): void {
    this.state = 'recording'
  }

  stop(): void {
    this.state = 'inactive'
    this.onstop?.()
  }
}

interface MockTrack {
  stop: Mock<() => void>
}

interface MockStream {
  getTracks: () => MockTrack[]
}

type GetUserMediaMock = Mock<(constraints?: MediaStreamConstraints) => Promise<MockStream>>

function createMockTrack(): MockTrack {
  return { stop: vi.fn<() => void>() }
}

function createMockStream(tracks: MockTrack[] = [createMockTrack()]): MockStream {
  return { getTracks: () => tracks }
}

const originalArrayBuffer = Blob.prototype.arrayBuffer

interface FakeDecodedAudio {
  numberOfChannels: number
  getChannelData: (channel: number) => Float32Array
}

interface FakeBiquadFilter {
  type: BiquadFilterType
  frequency: { value: number }
  Q: { value: number }
  connect: Mock<(destination: AudioNode) => void>
  disconnect: Mock<() => void>
}

interface MonitoringContextConfig {
  decodeError?: boolean
  decodeDelayMs?: number
}

function installMonitoringAudioContext(
  amplitude: () => number,
  config: MonitoringContextConfig = {},
) {
  const contexts: FakeAudioContext[] = []

  class FakeAudioContext {
    state: AudioContextState = 'running'
    close = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    resume = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)

    createMediaStreamSource = vi.fn(() => ({
      connect: vi.fn<(destination: AudioNode) => void>(),
      disconnect: vi.fn<() => void>(),
    }))

    createBiquadFilter = vi.fn<() => FakeBiquadFilter>(() => ({
      type: 'lowpass',
      frequency: { value: 0 },
      Q: { value: 0 },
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

    decodeAudioData: () => Promise<FakeDecodedAudio> = createDecoder(config)

    constructor() {
      contexts.push(this)
    }
  }

  Object.defineProperty(window, 'AudioContext', {
    value: FakeAudioContext,
    writable: true,
    configurable: true,
  })
  return contexts
}

function createDecoder(config: MonitoringContextConfig): () => Promise<FakeDecodedAudio> {
  const decoded: FakeDecodedAudio = {
    numberOfChannels: 1,
    getChannelData: () => new Float32Array([0.5, 0.5, 0.5, 0.5]),
  }
  if (config.decodeError) {
    return async () => {
      throw new Error('decode failed')
    }
  }
  if (config.decodeDelayMs !== undefined) {
    const delay = config.decodeDelayMs
    return () =>
      new Promise<FakeDecodedAudio>(resolve => {
        setTimeout(() => resolve(decoded), delay)
      })
  }
  return async () => decoded
}

describe('AudioRecorder.isSupported', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    Object.defineProperty(Blob.prototype, 'arrayBuffer', {
      value: originalArrayBuffer,
      configurable: true,
      writable: true,
    })
  })

  it('returns true when navigator.mediaDevices.getUserMedia and window.MediaRecorder exist', () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn() },
      writable: true,
      configurable: true,
    })
    Object.defineProperty(window, 'MediaRecorder', {
      value: FakeMediaRecorder,
      writable: true,
      configurable: true,
    })
    expect(AudioRecorder.isSupported()).toBe(true)
  })

  it('returns false when navigator.mediaDevices.getUserMedia is missing', () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {},
      writable: true,
      configurable: true,
    })
    Object.defineProperty(window, 'MediaRecorder', {
      value: FakeMediaRecorder,
      writable: true,
      configurable: true,
    })
    expect(AudioRecorder.isSupported()).toBe(false)
  })

  it('returns false when window.MediaRecorder is undefined', () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn() },
      writable: true,
      configurable: true,
    })
    Object.defineProperty(window, 'MediaRecorder', {
      value: undefined,
      writable: true,
      configurable: true,
    })
    expect(AudioRecorder.isSupported()).toBe(false)
  })
})

describe('AudioRecorder start', () => {
  let mockGetUserMedia: GetUserMediaMock
  let mockTrack: MockTrack
  let mockStream: MockStream
  let recorder: AudioRecorder
  let onStateChange: Mock<(state: AudioRecorderState) => void>
  let onError: Mock<(message: string) => void>
  let onDataAvailable: Mock<(blob: Blob) => void>
  let onNoSpeech: Mock<() => void>

  beforeEach(() => {
    FakeMediaRecorder._instances = []
    FakeMediaRecorder._supportedTypes = new Set([
      'audio/webm;codecs=opus',
      'audio/webm',
    ])
    Object.defineProperty(window, 'MediaRecorder', {
      value: FakeMediaRecorder,
      writable: true,
      configurable: true,
    })

    mockTrack = createMockTrack()
    mockStream = createMockStream([mockTrack])
    mockGetUserMedia = vi.fn<(constraints?: MediaStreamConstraints) => Promise<MockStream>>().mockResolvedValue(mockStream)
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: mockGetUserMedia },
      writable: true,
      configurable: true,
    })

    onStateChange = vi.fn<(state: AudioRecorderState) => void>()
    onError = vi.fn<(message: string) => void>()
    onDataAvailable = vi.fn<(blob: Blob) => void>()
    onNoSpeech = vi.fn<() => void>()

    recorder = new AudioRecorder()
    recorder.setOnStateChange(onStateChange)
    recorder.setOnError(onError)
    recorder.setOnDataAvailable(onDataAvailable)
    recorder.setOnNoSpeech(onNoSpeech)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('requests microphone with echoCancellation, noiseSuppression, and autoGainControl', async () => {
    await recorder.start()
    expect(mockGetUserMedia).toHaveBeenCalledWith({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })
  })

  it('selects the first supported MIME type from the preferred list', async () => {
    await recorder.start()
    const mr = FakeMediaRecorder._instances[0]
    expect(mr.mimeType).toBe('audio/webm;codecs=opus')
  })

  it('selects a lower-priority MIME when higher ones are unsupported', async () => {
    FakeMediaRecorder._supportedTypes = new Set(['audio/ogg;codecs=opus'])
    await recorder.start()
    const mr = FakeMediaRecorder._instances[0]
    expect(mr.mimeType).toBe('audio/ogg;codecs=opus')
  })

  it('constructs MediaRecorder without options when no MIME type is supported', async () => {
    FakeMediaRecorder._supportedTypes = new Set()
    await recorder.start()
    const mr = FakeMediaRecorder._instances[0]
    expect(mr.mimeType).toBe('')
  })

  it('transitions to recording state', async () => {
    await recorder.start()
    expect(recorder.getState()).toBe('recording')
    expect(onStateChange).toHaveBeenCalledWith('recording')
  })

})

describe('AudioRecorder stop', () => {
  let mockGetUserMedia: GetUserMediaMock
  let mockTrack: MockTrack
  let mockStream: MockStream
  let recorder: AudioRecorder
  let onStateChange: Mock<(state: AudioRecorderState) => void>
  let onDataAvailable: Mock<(blob: Blob) => void>
  let onNoSpeech: Mock<() => void>

  beforeEach(() => {
    FakeMediaRecorder._instances = []
    FakeMediaRecorder._supportedTypes = new Set(['audio/webm;codecs=opus'])
    Object.defineProperty(window, 'MediaRecorder', {
      value: FakeMediaRecorder,
      writable: true,
      configurable: true,
    })

    mockTrack = createMockTrack()
    mockStream = createMockStream([mockTrack])
    mockGetUserMedia = vi.fn<(constraints?: MediaStreamConstraints) => Promise<MockStream>>().mockResolvedValue(mockStream)
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: mockGetUserMedia },
      writable: true,
      configurable: true,
    })

    onStateChange = vi.fn<(state: AudioRecorderState) => void>()
    onDataAvailable = vi.fn<(blob: Blob) => void>()
    onNoSpeech = vi.fn<() => void>()

    recorder = new AudioRecorder()
    recorder.setOnStateChange(onStateChange)
    recorder.setOnDataAvailable(onDataAvailable)
    recorder.setOnNoSpeech(onNoSpeech)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('emits one combined blob via setOnDataAvailable and transitions to stopped', async () => {
    await recorder.start()

    const mr = FakeMediaRecorder._instances[0]
    const chunk1 = new Blob(['part1'], { type: 'audio/webm;codecs=opus' })
    const chunk2 = new Blob(['part2'], { type: 'audio/webm;codecs=opus' })
    mr.ondataavailable?.({ data: chunk1 })
    mr.ondataavailable?.({ data: chunk2 })

    recorder.stop()

    expect(mockTrack.stop).toHaveBeenCalled()
    expect(recorder.getState()).toBe('stopped')
    expect(onStateChange).toHaveBeenCalledWith('stopped')

    expect(onDataAvailable).toHaveBeenCalledTimes(1)
    const emittedBlob = onDataAvailable.mock.calls[0][0]
    expect(emittedBlob).toBeInstanceOf(Blob)
    expect(emittedBlob.type).toBe('audio/webm;codecs=opus')
  })

  it('stops all tracks after stopping', async () => {
    const track2 = createMockTrack()
    const stream2 = createMockStream([mockTrack, track2])
    mockGetUserMedia.mockResolvedValue(stream2)

    await recorder.start()
    recorder.stop()

    expect(mockTrack.stop).toHaveBeenCalledTimes(1)
    expect(track2.stop).toHaveBeenCalledTimes(1)
  })

  it('does nothing when not recording', async () => {
    recorder.stop()
    expect(onDataAvailable).not.toHaveBeenCalled()
    expect(onNoSpeech).not.toHaveBeenCalled()
    expect(recorder.getState()).toBe('idle')
  })

  it('uses first chunk type as fallback when no MIME type is configured or available', async () => {
    FakeMediaRecorder._supportedTypes = new Set()
    await recorder.start()

    const mr = FakeMediaRecorder._instances[0]
    expect(mr.mimeType).toBe('')

    const chunk1 = new Blob(['audio-data'], { type: 'audio/ogg' })
    mr.ondataavailable?.({ data: chunk1 })

    recorder.stop()

    expect(onDataAvailable).toHaveBeenCalledTimes(1)
    const emittedBlob = onDataAvailable.mock.calls[0][0]
    expect(emittedBlob.type).toBe('audio/ogg')
  })
})

describe('AudioRecorder no-speech', () => {
  let mockGetUserMedia: GetUserMediaMock
  let mockTrack: MockTrack
  let recorder: AudioRecorder
  let onDataAvailable: Mock<(blob: Blob) => void>
  let onNoSpeech: Mock<() => void>

  beforeEach(async () => {
    FakeMediaRecorder._instances = []
    FakeMediaRecorder._supportedTypes = new Set(['audio/webm;codecs=opus'])
    Object.defineProperty(window, 'MediaRecorder', {
      value: FakeMediaRecorder,
      writable: true,
      configurable: true,
    })

    mockTrack = createMockTrack()
    mockGetUserMedia = vi.fn<(constraints?: MediaStreamConstraints) => Promise<MockStream>>().mockResolvedValue(createMockStream([mockTrack]))
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: mockGetUserMedia },
      writable: true,
      configurable: true,
    })

    onDataAvailable = vi.fn<(blob: Blob) => void>()
    onNoSpeech = vi.fn<() => void>()

    recorder = new AudioRecorder()
    recorder.setOnDataAvailable(onDataAvailable)
    recorder.setOnNoSpeech(onNoSpeech)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('calls setOnNoSpeech when no chunks were collected', async () => {
    await recorder.start()
    recorder.stop()

    expect(onNoSpeech).toHaveBeenCalledTimes(1)
    expect(onDataAvailable).not.toHaveBeenCalled()
  })

  it('calls setOnNoSpeech when the combined blob is zero size', async () => {
    await recorder.start()

    const mr = FakeMediaRecorder._instances[0]
    mr.ondataavailable?.({ data: new Blob([], { type: 'audio/webm;codecs=opus' }) })

    recorder.stop()

    expect(onNoSpeech).toHaveBeenCalledTimes(1)
    expect(onDataAvailable).not.toHaveBeenCalled()
  })

  it('calls setOnNoSpeech when decoded audio has no energy', async () => {
    class FakeAudioContext {
      decodeAudioData = vi.fn().mockResolvedValue({
        numberOfChannels: 1,
        getChannelData: () => new Float32Array([0, 0, 0, 0]),
      })

      close = vi.fn().mockResolvedValue(undefined)
    }

    Object.defineProperty(window, 'AudioContext', {
      value: FakeAudioContext,
      writable: true,
      configurable: true,
    })
    Object.defineProperty(Blob.prototype, 'arrayBuffer', {
      value: vi.fn().mockResolvedValue(new ArrayBuffer(8)),
      configurable: true,
    })
    await recorder.start()

    const mr = FakeMediaRecorder._instances[0]
    mr.ondataavailable?.({ data: new Blob(['encoded-silence'], { type: 'audio/webm;codecs=opus' }) })

    recorder.stop()

    await waitFor(() => expect(onNoSpeech).toHaveBeenCalledTimes(1))
    expect(onDataAvailable).not.toHaveBeenCalled()
  })
})

describe('AudioRecorder abort and dispose', () => {
  let mockGetUserMedia: GetUserMediaMock
  let mockTrack: MockTrack
  let recorder: AudioRecorder
  let onDataAvailable: Mock<(blob: Blob) => void>
  let onStateChange: Mock<(state: AudioRecorderState) => void>

  beforeEach(async () => {
    FakeMediaRecorder._instances = []
    FakeMediaRecorder._supportedTypes = new Set(['audio/webm;codecs=opus'])
    Object.defineProperty(window, 'MediaRecorder', {
      value: FakeMediaRecorder,
      writable: true,
      configurable: true,
    })

    mockTrack = createMockTrack()
    mockGetUserMedia = vi.fn<(constraints?: MediaStreamConstraints) => Promise<MockStream>>().mockResolvedValue(createMockStream([mockTrack]))
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: mockGetUserMedia },
      writable: true,
      configurable: true,
    })

    onDataAvailable = vi.fn<(blob: Blob) => void>()
    onStateChange = vi.fn<(state: AudioRecorderState) => void>()

    recorder = new AudioRecorder()
    recorder.setOnDataAvailable(onDataAvailable)
    recorder.setOnStateChange(onStateChange)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('abort stops tracks and transitions to idle', async () => {
    await recorder.start()

    const mr = FakeMediaRecorder._instances[0]
    mr.ondataavailable?.({ data: new Blob(['audio-data']) })

    recorder.abort()

    expect(mockTrack.stop).toHaveBeenCalled()
    expect(onDataAvailable).not.toHaveBeenCalled()
    expect(recorder.getState()).toBe('idle')
  })

  it('dispose stops tracks and transitions to idle', async () => {
    await recorder.start()

    const mr = FakeMediaRecorder._instances[0]
    mr.ondataavailable?.({ data: new Blob(['audio-data']) })

    recorder.dispose()

    expect(mockTrack.stop).toHaveBeenCalled()
    expect(onDataAvailable).not.toHaveBeenCalled()
    expect(recorder.getState()).toBe('idle')
  })
})

describe('AudioRecorder error handling', () => {
  let recorder: AudioRecorder
  let onError: Mock<(message: string) => void>
  let onStateChange: Mock<(state: AudioRecorderState) => void>

  beforeEach(() => {
    Object.defineProperty(window, 'MediaRecorder', {
      value: FakeMediaRecorder,
      writable: true,
      configurable: true,
    })
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: vi.fn() },
      writable: true,
      configurable: true,
    })

    onError = vi.fn<(message: string) => void>()
    onStateChange = vi.fn<(state: AudioRecorderState) => void>()

    recorder = new AudioRecorder()
    recorder.setOnError(onError)
    recorder.setOnStateChange(onStateChange)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('maps NotAllowedError to Microphone permission denied', async () => {
    const error = new DOMException('Permission denied', 'NotAllowedError')
    navigator.mediaDevices.getUserMedia = vi.fn().mockRejectedValue(error)

    await expect(recorder.start()).rejects.toThrow()
    expect(onError).toHaveBeenCalledWith('Microphone permission denied')
    expect(recorder.getState()).toBe('error')
  })

  it('maps NotFoundError to No microphone found', async () => {
    const error = new DOMException('No device found', 'NotFoundError')
    navigator.mediaDevices.getUserMedia = vi.fn().mockRejectedValue(error)

    await expect(recorder.start()).rejects.toThrow()
    expect(onError).toHaveBeenCalledWith('No microphone found')
    expect(recorder.getState()).toBe('error')
  })

  it('maps other DOMException to formatted message', async () => {
    const error = new DOMException('Something else', 'SecurityError')
    navigator.mediaDevices.getUserMedia = vi.fn().mockRejectedValue(error)

    await expect(recorder.start()).rejects.toThrow()
    expect(onError).toHaveBeenCalledWith('Microphone error: Something else')
    expect(recorder.getState()).toBe('error')
  })

  it('maps non-DOMException errors to Failed to start recording', async () => {
    navigator.mediaDevices.getUserMedia = vi.fn().mockRejectedValue(new Error('Network error'))

    await expect(recorder.start()).rejects.toThrow()
    expect(onError).toHaveBeenCalledWith('Failed to start recording')
    expect(recorder.getState()).toBe('error')
  })

  it('transitions to error state on microphone failure', async () => {
    navigator.mediaDevices.getUserMedia = vi.fn().mockRejectedValue(new Error('fail'))

    await expect(recorder.start()).rejects.toThrow()
    expect(onStateChange).toHaveBeenCalledWith('error')
  })
})

describe('AudioRecorder endpointing', () => {
  let mockGetUserMedia: GetUserMediaMock
  let recorder: AudioRecorder
  let onDataAvailable: Mock<(blob: Blob) => void>
  let onNoSpeech: Mock<() => void>
  let onEndOfSpeech: Mock<(reason: SttEndOfSpeechReason) => void>

  beforeEach(() => {
    FakeMediaRecorder._instances = []
    FakeMediaRecorder._supportedTypes = new Set(['audio/webm;codecs=opus'])
    Object.defineProperty(window, 'MediaRecorder', {
      value: FakeMediaRecorder,
      writable: true,
      configurable: true,
    })

    mockGetUserMedia = vi.fn<(constraints?: MediaStreamConstraints) => Promise<MockStream>>().mockResolvedValue(createMockStream([createMockTrack()]))
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: mockGetUserMedia },
      writable: true,
      configurable: true,
    })

    onDataAvailable = vi.fn<(blob: Blob) => void>()
    onNoSpeech = vi.fn<() => void>()
    onEndOfSpeech = vi.fn<(reason: SttEndOfSpeechReason) => void>()

    recorder = new AudioRecorder()
    recorder.setOnDataAvailable(onDataAvailable)
    recorder.setOnNoSpeech(onNoSpeech)
  })

  afterEach(() => {
    Object.defineProperty(window, 'AudioContext', {
      value: undefined,
      writable: true,
      configurable: true,
    })
    Object.defineProperty(Blob.prototype, 'arrayBuffer', {
      value: originalArrayBuffer,
      configurable: true,
      writable: true,
    })
    vi.restoreAllMocks()
  })

  it('reports pause and stops recording after silence that follows speech', async () => {
    const speechStartedAt = Date.now()
    const contexts = installMonitoringAudioContext(() => (Date.now() - speechStartedAt < 600 ? 0.2 : 0))

    await recorder.start({
      endpointing: { pauseMs: 200, noSpeechTimeoutMs: 5000 },
      onEndOfSpeech,
    })

    await waitFor(() => expect(onEndOfSpeech).toHaveBeenCalledWith('pause'), { timeout: 3000 })

    expect(onEndOfSpeech).toHaveBeenCalledTimes(1)
    expect(recorder.getState()).toBe('stopped')
    expect(contexts[0].close).toHaveBeenCalled()
  })

  it('reports no-speech after the timeout without emitting audio data', async () => {
    installMonitoringAudioContext(() => 0)

    await recorder.start({
      endpointing: { pauseMs: 200, noSpeechTimeoutMs: 200 },
      onEndOfSpeech,
    })

    await waitFor(() => expect(onEndOfSpeech).toHaveBeenCalledWith('no-speech'), { timeout: 3000 })

    expect(onEndOfSpeech).toHaveBeenCalledTimes(1)
    expect(onNoSpeech).toHaveBeenCalledTimes(1)
    expect(onDataAvailable).not.toHaveBeenCalled()
    expect(recorder.getState()).toBe('stopped')
  })

  it('does not monitor audio when endpointing is not requested', async () => {
    const contexts = installMonitoringAudioContext(() => 0.2)

    await recorder.start()

    expect(contexts).toHaveLength(0)
    expect(onEndOfSpeech).not.toHaveBeenCalled()
    recorder.dispose()
  })

  it('starts recording without monitoring when AudioContext is unavailable', async () => {
    Object.defineProperty(window, 'AudioContext', {
      value: undefined,
      writable: true,
      configurable: true,
    })

    await expect(recorder.start({
      endpointing: { pauseMs: 200, noSpeechTimeoutMs: 200 },
      onEndOfSpeech,
    })).resolves.toBeUndefined()

    expect(recorder.getState()).toBe('recording')
    expect(onEndOfSpeech).not.toHaveBeenCalled()
    recorder.dispose()
  })

  it('clears the monitor without reporting end of speech on manual stop', async () => {
    const contexts = installMonitoringAudioContext(() => 0.2)

    await recorder.start({
      endpointing: { pauseMs: 150, noSpeechTimeoutMs: 5000 },
      onEndOfSpeech,
    })

    recorder.stop()

    expect(contexts[0].close).toHaveBeenCalled()
    expect(recorder.getState()).toBe('stopped')

    await new Promise((resolve) => setTimeout(resolve, 300))

    expect(onEndOfSpeech).not.toHaveBeenCalled()
  })

  it('does not treat steady ambient noise as speech', async () => {
    installMonitoringAudioContext(() => 0.02)

    await recorder.start({
      endpointing: { pauseMs: 200, noSpeechTimeoutMs: 300 },
      onEndOfSpeech,
    })

    await waitFor(() => expect(onEndOfSpeech).toHaveBeenCalledWith('no-speech'), { timeout: 3000 })

    expect(onEndOfSpeech).toHaveBeenCalledTimes(1)
    expect(onNoSpeech).toHaveBeenCalledTimes(1)
    expect(onDataAvailable).not.toHaveBeenCalled()
    expect(recorder.getState()).toBe('stopped')
  })

  it('does not accumulate isolated brief clicks into speech', async () => {
    const startedAt = Date.now()
    installMonitoringAudioContext(() => ((Date.now() - startedAt) % 300 < 40 ? 0.25 : 0))

    await recorder.start({
      endpointing: { pauseMs: 200, noSpeechTimeoutMs: 1800 },
      onEndOfSpeech,
    })

    await waitFor(() => expect(onEndOfSpeech).toHaveBeenCalledWith('no-speech'), { timeout: 4000 })

    expect(onEndOfSpeech).toHaveBeenCalledTimes(1)
    expect(onDataAvailable).not.toHaveBeenCalled()
  })

  it('reports no speech on manual stop after ambient noise only', async () => {
    installMonitoringAudioContext(() => 0.02)

    await recorder.start({
      endpointing: { pauseMs: 5000, noSpeechTimeoutMs: 5000 },
      onEndOfSpeech,
    })

    await new Promise((resolve) => setTimeout(resolve, 500))

    const mr = FakeMediaRecorder._instances[0]
    mr.ondataavailable?.({ data: new Blob(['ambient'], { type: 'audio/webm;codecs=opus' }) })

    recorder.stop()

    await waitFor(() => expect(onNoSpeech).toHaveBeenCalledTimes(1))
    expect(onDataAvailable).not.toHaveBeenCalled()
    expect(onEndOfSpeech).not.toHaveBeenCalled()
  })

  it('fails closed on a decode error when the live VAD never confirmed speech', async () => {
    installMonitoringAudioContext(() => 0, { decodeError: true })
    Object.defineProperty(Blob.prototype, 'arrayBuffer', {
      value: vi.fn().mockResolvedValue(new ArrayBuffer(8)),
      configurable: true,
    })

    await recorder.start({
      endpointing: { pauseMs: 5000, noSpeechTimeoutMs: 5000 },
      onEndOfSpeech,
    })

    const mr = FakeMediaRecorder._instances[0]
    mr.ondataavailable?.({ data: new Blob(['encoded'], { type: 'audio/webm;codecs=opus' }) })

    recorder.stop()

    await waitFor(() => expect(onNoSpeech).toHaveBeenCalledTimes(1))
    expect(onDataAvailable).not.toHaveBeenCalled()
  })

  it('emits audio on a decode error when the live VAD confirmed speech', async () => {
    installMonitoringAudioContext(() => 0.2, { decodeError: true })
    Object.defineProperty(Blob.prototype, 'arrayBuffer', {
      value: vi.fn().mockResolvedValue(new ArrayBuffer(8)),
      configurable: true,
    })

    await recorder.start({
      endpointing: { pauseMs: 5000, noSpeechTimeoutMs: 5000 },
      onEndOfSpeech,
    })

    await new Promise((resolve) => setTimeout(resolve, 1200))

    const mr = FakeMediaRecorder._instances[0]
    mr.ondataavailable?.({ data: new Blob(['encoded'], { type: 'audio/webm;codecs=opus' }) })

    recorder.stop()

    await waitFor(() => expect(onDataAvailable).toHaveBeenCalledTimes(1))
    expect(onNoSpeech).not.toHaveBeenCalled()
    expect(onEndOfSpeech).not.toHaveBeenCalled()
  })

  it('wires voice-band filters around the analyser and disconnects them on stop', async () => {
    const contexts = installMonitoringAudioContext(() => 0)

    await recorder.start({
      endpointing: { pauseMs: 5000, noSpeechTimeoutMs: 5000 },
      onEndOfSpeech,
    })

    const context = contexts[0]
    const filters = context.createBiquadFilter.mock.results.map(result => result.value)
    expect(filters).toHaveLength(2)
    expect(filters[0].type).toBe('highpass')
    expect(filters[0].frequency.value).toBe(300)
    expect(filters[0].Q.value).toBe(0.707)
    expect(filters[1].type).toBe('lowpass')
    expect(filters[1].frequency.value).toBe(3400)
    expect(filters[1].Q.value).toBe(0.707)

    const source = context.createMediaStreamSource.mock.results[0].value
    const analyser = context.createAnalyser.mock.results[0].value
    expect(source.connect).toHaveBeenCalledWith(filters[0])
    expect(filters[0].connect).toHaveBeenCalledWith(filters[1])
    expect(filters[1].connect).toHaveBeenCalledWith(analyser)

    recorder.stop()

    expect(filters[0].disconnect).toHaveBeenCalled()
    expect(filters[1].disconnect).toHaveBeenCalled()
  })
})

describe('AudioRecorder hold continuation', () => {
  let mockGetUserMedia: GetUserMediaMock
  let mockTrack: MockTrack
  let mockStream: MockStream
  let recorder: AudioRecorder
  let onDataAvailable: Mock<(blob: Blob) => void>
  let onNoSpeech: Mock<() => void>
  let onEndOfSpeech: Mock<(reason: SttEndOfSpeechReason) => void>
  let onContinuationStateChange: Mock<(state: AudioContinuationState) => void>

  function speechWindow(elapsed: number, windows: [number, number][]): number {
    return windows.some(([start, end]) => elapsed >= start && elapsed < end) ? 0.2 : 0
  }

  beforeEach(() => {
    FakeMediaRecorder._instances = []
    FakeMediaRecorder._supportedTypes = new Set(['audio/webm;codecs=opus'])
    Object.defineProperty(window, 'MediaRecorder', {
      value: FakeMediaRecorder,
      writable: true,
      configurable: true,
    })

    mockTrack = createMockTrack()
    mockStream = createMockStream([mockTrack])
    mockGetUserMedia = vi.fn<(constraints?: MediaStreamConstraints) => Promise<MockStream>>().mockResolvedValue(mockStream)
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: mockGetUserMedia },
      writable: true,
      configurable: true,
    })
    Object.defineProperty(Blob.prototype, 'arrayBuffer', {
      value: vi.fn().mockResolvedValue(new ArrayBuffer(8)),
      configurable: true,
      writable: true,
    })

    onDataAvailable = vi.fn<(blob: Blob) => void>()
    onNoSpeech = vi.fn<() => void>()
    onEndOfSpeech = vi.fn<(reason: SttEndOfSpeechReason) => void>()
    onContinuationStateChange = vi.fn<(state: AudioContinuationState) => void>()

    recorder = new AudioRecorder()
    recorder.setOnDataAvailable(onDataAvailable)
    recorder.setOnNoSpeech(onNoSpeech)
  })

  afterEach(() => {
    Object.defineProperty(window, 'AudioContext', {
      value: undefined,
      writable: true,
      configurable: true,
    })
    Object.defineProperty(Blob.prototype, 'arrayBuffer', {
      value: originalArrayBuffer,
      configurable: true,
      writable: true,
    })
    vi.restoreAllMocks()
  })

  it('rolls to a second MediaRecorder on the same live stream after a pause', async () => {
    const startedAt = Date.now()
    installMonitoringAudioContext(() => (Date.now() - startedAt < 600 ? 0.2 : 0))

    await recorder.start({
      endpointing: { pauseMs: 200, noSpeechTimeoutMs: 5000 },
      onEndOfSpeech,
      holdContinuation: true,
      onContinuationStateChange,
    })

    FakeMediaRecorder._instances[0].ondataavailable?.({
      data: new Blob(['segment-one'], { type: 'audio/webm;codecs=opus' }),
    })

    await waitFor(() => expect(onDataAvailable).toHaveBeenCalledTimes(1), { timeout: 4000 })

    expect(onEndOfSpeech).toHaveBeenCalledWith('pause')
    expect(mockTrack.stop).not.toHaveBeenCalled()
    expect(mockGetUserMedia).toHaveBeenCalledTimes(1)
    expect(recorder.getState()).toBe('recording')
    expect(FakeMediaRecorder._instances).toHaveLength(2)
    expect(FakeMediaRecorder._instances[1].stream).toBe(mockStream)
    expect(FakeMediaRecorder._instances[1].state).toBe('recording')
    expect(onNoSpeech).not.toHaveBeenCalled()

    recorder.commitTurn()
  })

  it('ends silently when the turn is committed during a silent continuation', async () => {
    const startedAt = Date.now()
    const contexts = installMonitoringAudioContext(() => (Date.now() - startedAt < 600 ? 0.2 : 0))

    await recorder.start({
      endpointing: { pauseMs: 200, noSpeechTimeoutMs: 5000 },
      onEndOfSpeech,
      holdContinuation: true,
      onContinuationStateChange,
    })

    FakeMediaRecorder._instances[0].ondataavailable?.({
      data: new Blob(['segment-one'], { type: 'audio/webm;codecs=opus' }),
    })

    await waitFor(() => expect(onDataAvailable).toHaveBeenCalledTimes(1), { timeout: 4000 })

    recorder.commitTurn()

    expect(mockTrack.stop).toHaveBeenCalled()
    expect(contexts[0].close).toHaveBeenCalled()
    expect(recorder.getState()).toBe('stopped')
    expect(onDataAvailable).toHaveBeenCalledTimes(1)
    expect(onNoSpeech).not.toHaveBeenCalled()
  })

  it('emits a second segment after the user resumes speaking and pauses again', async () => {
    const startedAt = Date.now()
    installMonitoringAudioContext(() =>
      speechWindow(Date.now() - startedAt, [[0, 600], [1400, 2400]]),
    )

    await recorder.start({
      endpointing: { pauseMs: 200, noSpeechTimeoutMs: 5000 },
      onEndOfSpeech,
      holdContinuation: true,
      onContinuationStateChange,
    })

    FakeMediaRecorder._instances[0].ondataavailable?.({
      data: new Blob(['segment-one'], { type: 'audio/webm;codecs=opus' }),
    })

    await waitFor(() => expect(FakeMediaRecorder._instances).toHaveLength(2), { timeout: 4000 })

    FakeMediaRecorder._instances[1].ondataavailable?.({
      data: new Blob(['segment-two!'], { type: 'audio/webm;codecs=opus' }),
    })

    await waitFor(() => expect(onContinuationStateChange).toHaveBeenCalledWith('speaking'), { timeout: 5000 })
    await waitFor(() => expect(onDataAvailable).toHaveBeenCalledTimes(2), { timeout: 6000 })

    const firstBlob = onDataAvailable.mock.calls[0][0]
    const secondBlob = onDataAvailable.mock.calls[1][0]
    expect(firstBlob.size).toBe(11)
    expect(secondBlob.size).toBe(12)
    expect(onEndOfSpeech).toHaveBeenCalledTimes(2)
    expect(onEndOfSpeech).toHaveBeenNthCalledWith(2, 'pause')
    expect(onNoSpeech).not.toHaveBeenCalled()
    expect(FakeMediaRecorder._instances).toHaveLength(3)
    expect(recorder.getState()).toBe('recording')

    recorder.commitTurn()

    expect(mockTrack.stop).toHaveBeenCalled()
    expect(recorder.getState()).toBe('stopped')
    expect(onDataAvailable).toHaveBeenCalledTimes(2)
  })

  it('toggles the continuation state for a brief click without rolling over', async () => {
    const startedAt = Date.now()
    installMonitoringAudioContext(() => {
      const elapsed = Date.now() - startedAt
      if (elapsed < 600) return 0.2
      return elapsed >= 1300 && elapsed < 1400 ? 0.3 : 0
    })

    await recorder.start({
      endpointing: { pauseMs: 200, noSpeechTimeoutMs: 5000 },
      onEndOfSpeech,
      holdContinuation: true,
      onContinuationStateChange,
    })

    FakeMediaRecorder._instances[0].ondataavailable?.({
      data: new Blob(['segment-one'], { type: 'audio/webm;codecs=opus' }),
    })

    await waitFor(() => expect(FakeMediaRecorder._instances).toHaveLength(2), { timeout: 4000 })

    await waitFor(() => expect(onContinuationStateChange).toHaveBeenCalledWith('speaking'), { timeout: 4000 })
    await waitFor(() => expect(onContinuationStateChange).toHaveBeenCalledWith('idle'), { timeout: 4000 })

    expect(FakeMediaRecorder._instances).toHaveLength(2)
    expect(onDataAvailable).toHaveBeenCalledTimes(1)
    expect(onNoSpeech).not.toHaveBeenCalled()

    recorder.commitTurn()
  })

  it('drops an in-flight rolled segment decode when aborted', async () => {
    const startedAt = Date.now()
    const contexts = installMonitoringAudioContext(() => (Date.now() - startedAt < 600 ? 0.2 : 0), {
      decodeDelayMs: 150,
    })

    await recorder.start({
      endpointing: { pauseMs: 200, noSpeechTimeoutMs: 5000 },
      onEndOfSpeech,
      holdContinuation: true,
      onContinuationStateChange,
    })

    FakeMediaRecorder._instances[0].ondataavailable?.({
      data: new Blob(['segment-one'], { type: 'audio/webm;codecs=opus' }),
    })

    await waitFor(() => expect(FakeMediaRecorder._instances).toHaveLength(2), { timeout: 4000 })

    recorder.abort()

    expect(mockTrack.stop).toHaveBeenCalled()
    expect(contexts[0].close).toHaveBeenCalled()
    expect(recorder.getState()).toBe('idle')

    await new Promise(resolve => setTimeout(resolve, 300))

    expect(onDataAvailable).not.toHaveBeenCalled()
    expect(onNoSpeech).not.toHaveBeenCalled()
  })
})
