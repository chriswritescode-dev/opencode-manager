import type { SttEndpointingOptions, SttEndOfSpeechReason } from '@/lib/webSpeechRecognizer'
import { LIVE_VAD_POLL_MS, SpeechActivityDetector, audioBufferHasSpeech } from '@/lib/speechActivityDetector'

export type AudioRecorderState = 'idle' | 'recording' | 'stopped' | 'error'

export type AudioContinuationState = 'idle' | 'speaking'

export interface AudioRecorderStartOptions {
  endpointing?: SttEndpointingOptions
  onEndOfSpeech?: (reason: SttEndOfSpeechReason) => void
  holdContinuation?: boolean
  onContinuationStateChange?: (state: AudioContinuationState) => void
}

interface RecordedSegment {
  chunks: Blob[]
  outputType: string
  firstChunkType: string
}

interface SegmentRecord {
  segment: RecordedSegment
  finishHandler: (segment: RecordedSegment) => void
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

async function blobHasSpeech(
  blob: Blob,
  AudioContextClass: AudioContextConstructor,
  fallbackOnDecodeError: boolean,
): Promise<boolean> {
  let context: AudioContext | null = null
  try {
    context = new AudioContextClass()
    const audioBuffer = await context.decodeAudioData(await blob.arrayBuffer())
    return audioBufferHasSpeech(audioBuffer)
  } catch {
    return fallbackOnDecodeError
  } finally {
    await context?.close().catch(() => undefined)
  }
}

export class AudioRecorder {
  private state: AudioRecorderState = 'idle'
  private mediaStream: MediaStream | null = null
  private mediaRecorder: MediaRecorder | null = null
  private isAborted = false

  private onStateChange?: (state: AudioRecorderState) => void
  private onError?: (error: string) => void
  private onDataAvailable?: (blob: Blob) => void
  private onNoSpeech?: () => void

  private endpointingOptions?: SttEndpointingOptions
  private endOfSpeechHandler?: (reason: SttEndOfSpeechReason) => void
  private vadContext: AudioContext | null = null
  private vadSource: MediaStreamAudioSourceNode | null = null
  private vadAnalyser: AnalyserNode | null = null
  private vadFilters: BiquadFilterNode[] = []
  private vadTimer: ReturnType<typeof setInterval> | null = null
  private vadActive = false
  private vadCalibrated = false
  private vadHasSpoken = false
  private vadDetector: SpeechActivityDetector | null = null

  private holdContinuation = false
  private continuationStateHandler?: (state: AudioContinuationState) => void
  private continuationSpeaking = false
  private inContinuation = false
  private sessionToken = 0
  private segmentRecords = new WeakMap<MediaRecorder, SegmentRecord>()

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
      this.sessionToken += 1
      this.endpointingOptions = options?.endpointing
      this.endOfSpeechHandler = options?.onEndOfSpeech
      this.holdContinuation = Boolean(options?.holdContinuation && options?.endpointing)
      this.continuationStateHandler = options?.onContinuationStateChange
      this.continuationSpeaking = false
      this.inContinuation = false
      this.vadActive = false
      this.vadCalibrated = false
      this.vadHasSpoken = false
      this.vadDetector = null

      if (options?.endpointing) {
        try {
          const AudioContextClass = getAudioContextConstructor()
          if (AudioContextClass) {
            const vadContext = new AudioContextClass()
            this.vadContext = vadContext
            if (vadContext.state === 'suspended') {
              void vadContext.resume?.().catch(() => undefined)
            }
          }
        } catch {
          this.vadContext = null
        }
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: DEFAULT_AUDIO_CONSTRAINTS })
      this.mediaStream = stream

      if (this.isAborted) {
        this.releaseResources()
        return
      }

      const recorder = this.createSegmentRecorder(stream, segment => this.finishRecording(segment))
      this.mediaRecorder = recorder
      recorder.start()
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

  private createSegmentRecorder(stream: MediaStream, onStopSegment: (segment: RecordedSegment) => void): MediaRecorder {
    const selectedMimeType = selectMimeType()
    const recorder = new MediaRecorder(
      stream,
      selectedMimeType ? { mimeType: selectedMimeType } : undefined,
    )
    const record: SegmentRecord = {
      segment: {
        chunks: [],
        outputType: recorder.mimeType || selectedMimeType || '',
        firstChunkType: '',
      },
      finishHandler: onStopSegment,
    }

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data.size > 0) {
        if (record.segment.chunks.length === 0 && event.data.type) {
          record.segment.firstChunkType = event.data.type
        }
        record.segment.chunks.push(event.data)
      }
    }

    recorder.onstop = () => {
      record.finishHandler({
        chunks: record.segment.chunks,
        outputType: record.segment.outputType,
        firstChunkType: record.segment.firstChunkType,
      })
    }

    recorder.onerror = () => {
      this.reset('error')
      this.onError?.('MediaRecorder error')
    }

    this.segmentRecords.set(recorder, record)
    return recorder
  }

  private buildSegmentBlob(segment: RecordedSegment): Blob {
    const type = segment.outputType || segment.firstChunkType || ''
    return new Blob(segment.chunks, { type })
  }

  private startEndpointingMonitor(): void {
    const endpointing = this.endpointingOptions
    const onEndOfSpeech = this.endOfSpeechHandler
    const stream = this.mediaStream
    if (!endpointing || !stream) return

    let context = this.vadContext
    if (!context) {
      const AudioContextClass = getAudioContextConstructor()
      if (!AudioContextClass) return
      try {
        context = new AudioContextClass()
      } catch {
        return
      }
      this.vadContext = context
    }
    const vadContext = context

    let analyser: AnalyserNode
    try {
      if (vadContext.state === 'suspended') {
        void vadContext.resume?.().catch(() => undefined)
      }
      const source = vadContext.createMediaStreamSource(stream)
      analyser = vadContext.createAnalyser()
      analyser.fftSize = 2048
      if (vadContext.createBiquadFilter !== undefined) {
        const highpass = vadContext.createBiquadFilter()
        highpass.type = 'highpass'
        highpass.frequency.value = 300
        highpass.Q.value = 0.707
        const lowpass = vadContext.createBiquadFilter()
        lowpass.type = 'lowpass'
        lowpass.frequency.value = 3400
        lowpass.Q.value = 0.707
        source.connect(highpass)
        highpass.connect(lowpass)
        lowpass.connect(analyser)
        this.vadFilters = [highpass, lowpass]
      } else {
        source.connect(analyser)
      }
      this.vadSource = source
      this.vadAnalyser = analyser
    } catch {
      this.stopEndpointingMonitor()
      return
    }

    const detector = new SpeechActivityDetector({
      pauseMs: endpointing.pauseMs,
      noSpeechTimeoutMs: endpointing.noSpeechTimeoutMs,
      pollIntervalMs: LIVE_VAD_POLL_MS,
    })
    this.vadDetector = detector
    this.vadActive = true

    const floatSamples = new Float32Array(analyser.fftSize)
    const byteSamples = new Uint8Array(analyser.fftSize)

    this.vadTimer = setInterval(() => {
      const now = Date.now()
      const activeDetector = this.vadDetector
      if (!activeDetector) return

      if (vadContext.state === 'suspended') {
        void vadContext.resume?.().catch(() => undefined)
        if (activeDetector.checkTimeout(now) === 'no-speech') {
          this.stopEndpointingMonitor()
          onEndOfSpeech?.('no-speech')
          this.abortForNoSpeech()
        }
        return
      }

      const rms = readAnalyserRms(analyser, floatSamples, byteSamples)
      const decision = activeDetector.processFrame(rms, now)
      this.vadCalibrated = activeDetector.isCalibrated
      this.vadHasSpoken = activeDetector.hasSpoken

      if (this.inContinuation) {
        const speaking = activeDetector.isSpeechCandidate
        if (speaking !== this.continuationSpeaking) {
          this.continuationSpeaking = speaking
          this.continuationStateHandler?.(speaking ? 'speaking' : 'idle')
        }
      }

      if (decision === 'pause') {
        if (this.holdContinuation) {
          this.rolloverSegment(activeDetector.noiseFloor, endpointing.pauseMs, onEndOfSpeech)
          return
        }
        this.stopEndpointingMonitor()
        onEndOfSpeech?.('pause')
        this.stop()
        return
      }

      if (decision === 'no-speech') {
        this.stopEndpointingMonitor()
        onEndOfSpeech?.('no-speech')
        this.abortForNoSpeech()
      }
    }, LIVE_VAD_POLL_MS)
  }

  private rolloverSegment(
    noiseFloor: number,
    pauseMs: number,
    onEndOfSpeech?: (reason: SttEndOfSpeechReason) => void,
  ): void {
    const stream = this.mediaStream
    const closingRecorder = this.mediaRecorder
    const token = this.sessionToken
    const hadSpeech = this.vadHasSpoken
    const wasCalibrated = this.vadCalibrated
    const wasVadActive = this.vadActive

    if (!stream || !closingRecorder || closingRecorder.state !== 'recording') {
      this.stopEndpointingMonitor()
      onEndOfSpeech?.('pause')
      this.stop()
      return
    }

    const closingRecord = this.segmentRecords.get(closingRecorder)
    if (!closingRecord) {
      this.stopEndpointingMonitor()
      onEndOfSpeech?.('pause')
      this.stop()
      return
    }

    let nextRecorder: MediaRecorder
    try {
      nextRecorder = this.createSegmentRecorder(stream, segment => this.finishRecording(segment))
      nextRecorder.start()
    } catch {
      this.stopEndpointingMonitor()
      onEndOfSpeech?.('pause')
      this.stop()
      return
    }

    this.mediaRecorder = nextRecorder
    this.vadDetector = new SpeechActivityDetector({
      pauseMs,
      pollIntervalMs: LIVE_VAD_POLL_MS,
      initialNoiseFloor: noiseFloor,
      skipWarmup: true,
    })
    this.inContinuation = true
    this.vadCalibrated = true
    this.vadHasSpoken = false

    closingRecord.finishHandler = segment =>
      this.finishRolledSegment(segment, token, wasVadActive, wasCalibrated, hadSpeech)

    onEndOfSpeech?.('pause')
    if (this.continuationSpeaking) {
      this.continuationSpeaking = false
      this.continuationStateHandler?.('idle')
    }
    closingRecorder.stop()
  }

  private finishRolledSegment(
    segment: RecordedSegment,
    token: number,
    wasVadActive: boolean,
    wasCalibrated: boolean,
    hadSpeech: boolean,
  ): void {
    if (this.isAborted || this.sessionToken !== token) return

    const combinedBlob = this.buildSegmentBlob(segment)
    if (segment.chunks.length === 0 || combinedBlob.size === 0) {
      this.onNoSpeech?.()
      return
    }

    if (wasVadActive && wasCalibrated && !hadSpeech) {
      this.onNoSpeech?.()
      return
    }

    const AudioContextClass = getAudioContextConstructor()
    if (!AudioContextClass) {
      this.onDataAvailable?.(combinedBlob)
      return
    }

    void this.deliverRolledSegment(combinedBlob, AudioContextClass, token, wasVadActive, hadSpeech)
  }

  private async deliverRolledSegment(
    combinedBlob: Blob,
    AudioContextClass: AudioContextConstructor,
    token: number,
    wasVadActive: boolean,
    hadSpeech: boolean,
  ): Promise<void> {
    const hasSpeech = await blobHasSpeech(
      combinedBlob,
      AudioContextClass,
      wasVadActive ? hadSpeech : true,
    )
    if (this.isAborted || this.sessionToken !== token) return

    if (hasSpeech) {
      this.onDataAvailable?.(combinedBlob)
    } else {
      this.onNoSpeech?.()
    }
  }

  commitTurn(): void {
    this.isAborted = true
    this.stopEndpointingMonitor()
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
      this.mediaRecorder.stop()
    }
    this.reset('stopped')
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

    this.vadFilters.forEach(filter => filter.disconnect())
    this.vadFilters = []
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

  private finishRecording(segment: RecordedSegment): void {
    if (this.isAborted) {
      return
    }

    const combinedBlob = this.buildSegmentBlob(segment)

    if (segment.chunks.length === 0 || combinedBlob.size === 0) {
      this.onNoSpeech?.()
      this.reset('stopped')
      return
    }

    if (this.vadActive && this.vadCalibrated && !this.vadHasSpoken) {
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
    const hasSpeech = await blobHasSpeech(
      combinedBlob,
      AudioContextClass,
      this.vadActive ? this.vadHasSpoken : true,
    )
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
    this.sessionToken += 1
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
  }

  private reset(nextState: AudioRecorderState): void {
    this.releaseResources()
    this.vadActive = false
    this.vadCalibrated = false
    this.vadHasSpoken = false
    this.vadDetector = null
    this.holdContinuation = false
    this.continuationStateHandler = undefined
    this.continuationSpeaking = false
    this.inContinuation = false
    this.setState(nextState)
  }
}
