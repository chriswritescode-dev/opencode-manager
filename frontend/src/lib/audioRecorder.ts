import type { SttEndpointingOptions, SttEndOfSpeechReason } from '@/lib/webSpeechRecognizer'

export type AudioRecorderState = 'idle' | 'recording' | 'stopped' | 'error'

export interface AudioRecorderStartOptions {
  endpointing?: SttEndpointingOptions
  onEndOfSpeech?: (reason: SttEndOfSpeechReason) => void
}

const DEFAULT_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
}

const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/ogg',
  'audio/mp4',
  'audio/wav',
]
const SPEECH_RMS_THRESHOLD = 0.005
const SPEECH_PEAK_THRESHOLD = 0.02
const LIVE_VAD_POLL_MS = 80
const LIVE_SPEECH_RMS_THRESHOLD = 0.015
const MIN_SPEECH_DURATION_MS = 160

type AudioContextConstructor = new () => AudioContext

declare global {
  interface Window {
    webkitAudioContext?: AudioContextConstructor
  }
}

function selectMimeType(): string | undefined {
  return PREFERRED_MIME_TYPES.find(type => MediaRecorder.isTypeSupported(type))
}

function getAudioContextConstructor(): AudioContextConstructor | null {
  if (!('window' in globalThis)) return null
  return window.AudioContext ?? window.webkitAudioContext ?? null
}

function computeFloatRms(samples: Float32Array): number {
  if (samples.length === 0) return 0
  let sumSquares = 0
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i]
    sumSquares += sample * sample
  }
  return Math.sqrt(sumSquares / samples.length)
}

function computeByteRms(samples: Uint8Array): number {
  if (samples.length === 0) return 0
  let sumSquares = 0
  for (let i = 0; i < samples.length; i++) {
    const sample = (samples[i] - 128) / 128
    sumSquares += sample * sample
  }
  return Math.sqrt(sumSquares / samples.length)
}

type ReadableAnalyser = Partial<Pick<AnalyserNode, 'getFloatTimeDomainData' | 'getByteTimeDomainData'>>

function readAnalyserRms(
  analyser: ReadableAnalyser,
  floatSamples: Float32Array<ArrayBuffer>,
  byteSamples: Uint8Array<ArrayBuffer>,
): number {
  if (analyser.getFloatTimeDomainData) {
    analyser.getFloatTimeDomainData(floatSamples)
    return computeFloatRms(floatSamples)
  }
  if (analyser.getByteTimeDomainData) {
    analyser.getByteTimeDomainData(byteSamples)
    return computeByteRms(byteSamples)
  }
  return 0
}

async function blobHasSpeech(blob: Blob, AudioContextClass: AudioContextConstructor): Promise<boolean> {
  let context: AudioContext | null = null
  try {
    context = new AudioContextClass()
    const audioBuffer = await context.decodeAudioData(await blob.arrayBuffer())
    let peak = 0
    let sumSquares = 0
    let sampleCount = 0

    for (let channel = 0; channel < audioBuffer.numberOfChannels; channel++) {
      const samples = audioBuffer.getChannelData(channel)
      for (let i = 0; i < samples.length; i++) {
        const sample = samples[i]
        const amplitude = Math.abs(sample)
        peak = Math.max(peak, amplitude)
        sumSquares += sample * sample
        sampleCount++
      }
    }

    if (sampleCount === 0) return false
    const rms = Math.sqrt(sumSquares / sampleCount)
    return rms >= SPEECH_RMS_THRESHOLD || peak >= SPEECH_PEAK_THRESHOLD
  } catch {
    return true
  } finally {
    await context?.close().catch(() => undefined)
  }
}

export class AudioRecorder {
  private state: AudioRecorderState = 'idle'
  private mediaStream: MediaStream | null = null
  private mediaRecorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private firstChunkType = ''
  private isAborted = false
  private outputType = ''

  private onStateChange?: (state: AudioRecorderState) => void
  private onError?: (error: string) => void
  private onDataAvailable?: (blob: Blob) => void
  private onNoSpeech?: () => void

  private endpointingOptions?: SttEndpointingOptions
  private endOfSpeechHandler?: (reason: SttEndOfSpeechReason) => void
  private vadContext: AudioContext | null = null
  private vadSource: MediaStreamAudioSourceNode | null = null
  private vadAnalyser: AnalyserNode | null = null
  private vadTimer: ReturnType<typeof setInterval> | null = null

  static isSupported(): boolean {
    return (
      'navigator' in globalThis &&
      globalThis.navigator.mediaDevices !== undefined &&
      globalThis.navigator.mediaDevices.getUserMedia !== undefined &&
      'window' in globalThis &&
      window.MediaRecorder !== undefined
    )
  }

  getState(): AudioRecorderState {
    return this.state
  }

  setOnStateChange(callback: (state: AudioRecorderState) => void): void {
    this.onStateChange = callback
  }

  setOnError(callback: (error: string) => void): void {
    this.onError = callback
  }

  setOnDataAvailable(callback: (blob: Blob) => void): void {
    this.onDataAvailable = callback
  }

  setOnNoSpeech(callback: () => void): void {
    this.onNoSpeech = callback
  }

  private setState(newState: AudioRecorderState): void {
    this.state = newState
    this.onStateChange?.(newState)
  }

  async start(options?: AudioRecorderStartOptions): Promise<void> {
    if (!AudioRecorder.isSupported()) {
      this.setState('error')
      this.onError?.('Audio recording is not supported in this browser')
      throw new Error('Audio recording is not supported in this browser')
    }

    try {
      this.isAborted = false
      this.chunks = []
      this.firstChunkType = ''
      this.endpointingOptions = options?.endpointing
      this.endOfSpeechHandler = options?.onEndOfSpeech

      this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: DEFAULT_AUDIO_CONSTRAINTS })

      if (this.isAborted) {
        this.releaseResources()
        return
      }

      const selectedMimeType = selectMimeType()
      this.mediaRecorder = new MediaRecorder(
        this.mediaStream,
        selectedMimeType ? { mimeType: selectedMimeType } : undefined,
      )

      this.outputType = this.mediaRecorder.mimeType || selectedMimeType || ''

      this.mediaRecorder.ondataavailable = (e: BlobEvent) => {
        if (e.data.size > 0) {
          if (this.chunks.length === 0 && e.data.type) {
            this.firstChunkType = e.data.type
          }
          this.chunks.push(e.data)
        }
      }

      this.mediaRecorder.onstop = () => {
        this.finishRecording()
      }

      this.mediaRecorder.onerror = () => {
        this.reset('error')
        this.onError?.('MediaRecorder error')
      }

      this.mediaRecorder.start()
      this.setState('recording')
      this.startEndpointingMonitor()
    } catch (error) {
      this.reset('error')

      if (error instanceof DOMException) {
        if (error.name === 'NotAllowedError') {
          this.onError?.('Microphone permission denied')
        } else if (error.name === 'NotFoundError') {
          this.onError?.('No microphone found')
        } else {
          this.onError?.(`Microphone error: ${error.message}`)
        }
      } else {
        this.onError?.('Failed to start recording')
      }

      throw error
    }
  }

  private startEndpointingMonitor(): void {
    const endpointing = this.endpointingOptions
    const onEndOfSpeech = this.endOfSpeechHandler
    const stream = this.mediaStream
    if (!endpointing || !stream) return

    const AudioContextClass = getAudioContextConstructor()
    if (!AudioContextClass) return

    let analyser: AnalyserNode
    try {
      const context = new AudioContextClass()
      this.vadContext = context
      if (context.state === 'suspended') {
        void context.resume?.().catch(() => undefined)
      }
      const source = context.createMediaStreamSource(stream)
      analyser = context.createAnalyser()
      analyser.fftSize = 2048
      source.connect(analyser)
      this.vadSource = source
      this.vadAnalyser = analyser
    } catch {
      this.stopEndpointingMonitor()
      return
    }

    const floatSamples = new Float32Array(analyser.fftSize)
    const byteSamples = new Uint8Array(analyser.fftSize)
    const startedAt = Date.now()
    let speechAccumulatedMs = 0
    let hasSpoken = false
    let lastSpeechAt = 0

    this.vadTimer = setInterval(() => {
      const now = Date.now()
      const rms = readAnalyserRms(analyser, floatSamples, byteSamples)

      if (rms >= LIVE_SPEECH_RMS_THRESHOLD) {
        speechAccumulatedMs += LIVE_VAD_POLL_MS
        lastSpeechAt = now
        if (speechAccumulatedMs >= MIN_SPEECH_DURATION_MS) {
          hasSpoken = true
        }
      }

      if (hasSpoken && now - lastSpeechAt >= endpointing.pauseMs) {
        this.stopEndpointingMonitor()
        onEndOfSpeech?.('pause')
        this.stop()
        return
      }

      if (!hasSpoken && endpointing.noSpeechTimeoutMs !== undefined && now - startedAt >= endpointing.noSpeechTimeoutMs) {
        this.stopEndpointingMonitor()
        onEndOfSpeech?.('no-speech')
        this.abortForNoSpeech()
      }
    }, LIVE_VAD_POLL_MS)
  }

  private abortForNoSpeech(): void {
    this.isAborted = true
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
      this.mediaRecorder.stop()
    }
    this.onNoSpeech?.()
    this.reset('stopped')
  }

  private stopEndpointingMonitor(): void {
    if (this.vadTimer !== null) {
      clearInterval(this.vadTimer)
      this.vadTimer = null
    }

    this.vadSource?.disconnect()
    this.vadAnalyser?.disconnect()
    this.vadSource = null
    this.vadAnalyser = null

    const context = this.vadContext
    this.vadContext = null
    if (context) {
      void context.close().catch(() => undefined)
    }
  }

  stop(): void {
    this.stopEndpointingMonitor()
    if (!this.mediaRecorder || this.mediaRecorder.state !== 'recording') {
      return
    }
    this.mediaRecorder.stop()
  }

  private finishRecording(): void {
    if (this.isAborted) {
      return
    }

    const type = this.outputType || this.firstChunkType || ''
    const combinedBlob = new Blob(this.chunks, { type })

    if (this.chunks.length === 0 || combinedBlob.size === 0) {
      this.onNoSpeech?.()
      this.reset('stopped')
      return
    }

    const AudioContextClass = getAudioContextConstructor()
    if (!AudioContextClass) {
      this.onDataAvailable?.(combinedBlob)
      this.reset('stopped')
      return
    }

    void this.finishRecordingWithSpeechDetection(combinedBlob, AudioContextClass)
  }

  private async finishRecordingWithSpeechDetection(combinedBlob: Blob, AudioContextClass: AudioContextConstructor): Promise<void> {
    const hasSpeech = await blobHasSpeech(combinedBlob, AudioContextClass)
    if (this.isAborted) {
      return
    }

    if (hasSpeech) {
      this.onDataAvailable?.(combinedBlob)
    } else {
      this.onNoSpeech?.()
    }

    this.reset('stopped')
  }

  abort(): void {
    this.teardown()
  }

  dispose(): void {
    this.teardown()
  }

  private teardown(): void {
    this.isAborted = true
    this.stopEndpointingMonitor()
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
      this.mediaRecorder.stop()
    }
    this.reset('idle')
  }

  private stopTracks(): void {
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach(track => track.stop())
    }
  }

  private releaseResources(): void {
    this.stopEndpointingMonitor()
    this.stopTracks()
    this.mediaRecorder = null
    this.mediaStream = null
    this.chunks = []
    this.firstChunkType = ''
    this.outputType = ''
  }

  private reset(nextState: AudioRecorderState): void {
    this.releaseResources()
    this.setState(nextState)
  }
}
