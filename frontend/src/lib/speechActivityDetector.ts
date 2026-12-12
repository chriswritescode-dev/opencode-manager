export const LIVE_VAD_POLL_MS = 50

export type SpeechActivityDecision = 'continue' | 'pause' | 'no-speech'

export interface SpeechActivityDetectorOptions {
  pauseMs: number
  noSpeechTimeoutMs?: number
  pollIntervalMs?: number
  startedAt?: number
  initialNoiseFloor?: number
  skipWarmup?: boolean
}

const BLOB_FRAME_MS = 50
const BLOB_MIN_SPEECH_MS = 200
const BLOB_MIN_FRAME_RMS = 0.025
const BLOB_NOISE_FLOOR_CAP = 0.035
const BLOB_NOISE_FLOOR_MULTIPLIER = 2.2

function computeFrameRms(channels: Float32Array[], start: number, length: number): number {
  let maxRms = 0
  for (const samples of channels) {
    const end = Math.min(samples.length, start + length)
    let sumSquares = 0
    let count = 0
    for (let i = start; i < end; i++) {
      sumSquares += samples[i] * samples[i]
      count++
    }
    if (count === 0) continue
    const rms = Math.sqrt(sumSquares / count)
    if (rms > maxRms) maxRms = rms
  }
  return maxRms
}

function computeCombinedRms(channels: Float32Array[]): number {
  let sumSquares = 0
  let count = 0
  for (const samples of channels) {
    for (let i = 0; i < samples.length; i++) {
      sumSquares += samples[i] * samples[i]
      count++
    }
  }
  if (count === 0) return 0
  return Math.sqrt(sumSquares / count)
}

export class SpeechActivityDetector {
  static readonly WARMUP_MS = 250
  static readonly MIN_CONSECUTIVE_SPEECH_MS = 250
  static readonly MAX_ONSET_GAP_MS = 100
  static readonly INITIAL_NOISE_FLOOR = 0.008
  static readonly MAX_AMBIENT_NOISE_FLOOR = 0.045
  static readonly MIN_ONSET_RMS = 0.032
  static readonly MIN_CONTINUE_RMS = 0.02
  static readonly ONSET_FLOOR_MULTIPLIER = 2.6
  static readonly ONSET_FLOOR_MARGIN = 0.018
  static readonly CONTINUE_FLOOR_MULTIPLIER = 1.8
  static readonly CONTINUE_FLOOR_MARGIN = 0.01
  static readonly WARMUP_ALPHA = 0.35
  static readonly FLOOR_DOWN_ALPHA = 0.15
  static readonly FLOOR_UP_ALPHA = 0.04

  private readonly pauseMs: number
  private readonly noSpeechTimeoutMs?: number
  private readonly pollIntervalMs: number
  private readonly startedAt: number
  private readonly warmupMs: number

  private calibrated = false
  private spoken = false
  private floor = SpeechActivityDetector.INITIAL_NOISE_FLOOR
  private consecutiveSpeechMs = 0
  private onsetGapMs = 0
  private lastSpeechAt = 0

  constructor(options: SpeechActivityDetectorOptions) {
    this.pauseMs = options.pauseMs
    this.noSpeechTimeoutMs = options.noSpeechTimeoutMs
    this.pollIntervalMs = options.pollIntervalMs ?? LIVE_VAD_POLL_MS
    this.startedAt = options.startedAt ?? Date.now()
    this.floor =
      options.initialNoiseFloor !== undefined
        ? Math.min(
            SpeechActivityDetector.MAX_AMBIENT_NOISE_FLOOR,
            Math.max(0, options.initialNoiseFloor),
          )
        : SpeechActivityDetector.INITIAL_NOISE_FLOOR
    this.warmupMs = options.skipWarmup
      ? 0
      : options.noSpeechTimeoutMs !== undefined
        ? Math.min(SpeechActivityDetector.WARMUP_MS, Math.floor(options.noSpeechTimeoutMs / 2))
        : SpeechActivityDetector.WARMUP_MS
    if (options.skipWarmup) {
      this.calibrated = true
    }
  }

  get hasSpoken(): boolean {
    return this.spoken
  }

  get isSpeechCandidate(): boolean {
    return this.spoken || this.consecutiveSpeechMs > 0
  }

  get isCalibrated(): boolean {
    return this.calibrated
  }

  get noiseFloor(): number {
    return this.floor
  }

  checkTimeout(now: number): 'continue' | 'no-speech' {
    if (!this.spoken && this.noSpeechTimeoutMs !== undefined && now - this.startedAt >= this.noSpeechTimeoutMs) {
      return 'no-speech'
    }
    return 'continue'
  }

  processFrame(rms: number, now: number): SpeechActivityDecision {
    const elapsed = now - this.startedAt

    if (elapsed < this.warmupMs) {
      if (rms < SpeechActivityDetector.MAX_AMBIENT_NOISE_FLOOR) {
        this.floor += SpeechActivityDetector.WARMUP_ALPHA * (rms - this.floor)
      }
      return this.checkTimeout(now)
    }

    this.calibrated = true

    const onsetThreshold = Math.max(
      SpeechActivityDetector.MIN_ONSET_RMS,
      this.floor * SpeechActivityDetector.ONSET_FLOOR_MULTIPLIER,
      this.floor + SpeechActivityDetector.ONSET_FLOOR_MARGIN,
    )
    const continueThreshold = Math.max(
      SpeechActivityDetector.MIN_CONTINUE_RMS,
      this.floor * SpeechActivityDetector.CONTINUE_FLOOR_MULTIPLIER,
      this.floor + SpeechActivityDetector.CONTINUE_FLOOR_MARGIN,
    )

    if (!this.spoken) {
      if (rms >= onsetThreshold) {
        this.consecutiveSpeechMs += this.pollIntervalMs
        this.onsetGapMs = 0
        this.lastSpeechAt = now
        if (this.consecutiveSpeechMs >= SpeechActivityDetector.MIN_CONSECUTIVE_SPEECH_MS) {
          this.spoken = true
        }
      } else {
        this.onsetGapMs += this.pollIntervalMs
        if (this.onsetGapMs > SpeechActivityDetector.MAX_ONSET_GAP_MS) {
          this.consecutiveSpeechMs = 0
        }
        const alpha = rms < this.floor ? SpeechActivityDetector.FLOOR_DOWN_ALPHA : SpeechActivityDetector.FLOOR_UP_ALPHA
        this.floor = Math.min(
          SpeechActivityDetector.MAX_AMBIENT_NOISE_FLOOR,
          this.floor + alpha * (rms - this.floor),
        )
      }
    } else {
      if (rms >= continueThreshold) {
        this.lastSpeechAt = now
      } else if (rms < this.floor) {
        this.floor += SpeechActivityDetector.FLOOR_DOWN_ALPHA * (rms - this.floor)
      }

      if (now - this.lastSpeechAt >= this.pauseMs) {
        return 'pause'
      }
    }

    return this.checkTimeout(now)
  }
}

export interface DecodedAudioLike {
  numberOfChannels: number
  sampleRate?: number
  getChannelData(channel: number): Float32Array
}

export function audioBufferHasSpeech(audioBuffer: DecodedAudioLike): boolean {
  if (audioBuffer.numberOfChannels <= 0) return false

  const channels: Float32Array[] = []
  let sampleLength = 0
  for (let channel = 0; channel < audioBuffer.numberOfChannels; channel++) {
    const samples = audioBuffer.getChannelData(channel)
    channels.push(samples)
    sampleLength = Math.max(sampleLength, samples.length)
  }
  if (sampleLength === 0) return false

  const sampleRate = audioBuffer.sampleRate && audioBuffer.sampleRate > 0 ? audioBuffer.sampleRate : 16000
  const frameSize = Math.max(1, Math.round((sampleRate * BLOB_FRAME_MS) / 1000))

  if (sampleLength < frameSize) {
    return computeCombinedRms(channels) >= BLOB_MIN_FRAME_RMS
  }

  const frameRmsList: number[] = []
  for (let start = 0; start + frameSize <= sampleLength; start += frameSize) {
    frameRmsList.push(computeFrameRms(channels, start, frameSize))
  }
  const remainder = sampleLength % frameSize
  if (remainder >= frameSize / 2) {
    frameRmsList.push(computeFrameRms(channels, sampleLength - remainder, remainder))
  }

  let noiseFloor = 0
  if (frameRmsList.length >= 4) {
    const sorted = [...frameRmsList].sort((a, b) => a - b)
    noiseFloor = Math.min(BLOB_NOISE_FLOOR_CAP, sorted[Math.floor((sorted.length - 1) * 0.2)])
  }

  const threshold = Math.max(BLOB_MIN_FRAME_RMS, noiseFloor * BLOB_NOISE_FLOOR_MULTIPLIER)
  const activeFrames = frameRmsList.filter(rms => rms >= threshold).length
  return activeFrames >= Math.min(Math.ceil(BLOB_MIN_SPEECH_MS / BLOB_FRAME_MS), frameRmsList.length)
}
