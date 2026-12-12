import { describe, it, expect } from 'vitest'
import {
  LIVE_VAD_POLL_MS,
  SpeechActivityDetector,
  audioBufferHasSpeech,
  type DecodedAudioLike,
  type SpeechActivityDecision,
} from './speechActivityDetector'

interface FrameResult {
  at: number
  decision: SpeechActivityDecision
}

function runFrames(
  detector: SpeechActivityDetector,
  rmsAt: (elapsed: number) => number,
  durationMs: number,
  pollMs = LIVE_VAD_POLL_MS,
): FrameResult[] {
  const results: FrameResult[] = []
  for (let elapsed = 0; elapsed <= durationMs; elapsed += pollMs) {
    results.push({ at: elapsed, decision: detector.processFrame(rmsAt(elapsed), elapsed) })
  }
  return results
}

const SAMPLE_RATE = 16000

function createBuffer(channels: Float32Array[], sampleRate?: number): DecodedAudioLike {
  return {
    numberOfChannels: channels.length,
    sampleRate,
    getChannelData: channel => channels[channel],
  }
}

function createSignal(
  durationMs: number,
  amplitudeAt: (elapsedMs: number) => number,
): Float32Array {
  const length = Math.round((SAMPLE_RATE * durationMs) / 1000)
  const samples = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    const amplitude = amplitudeAt((i / SAMPLE_RATE) * 1000)
    samples[i] = i % 2 === 0 ? amplitude : -amplitude
  }
  return samples
}

describe('Live VAD poll interval', () => {
  it('polls every 50ms', () => {
    expect(LIVE_VAD_POLL_MS).toBe(50)
  })
})

describe('SpeechActivityDetector', () => {
  it('keeps silence from counting as speech', () => {
    const detector = new SpeechActivityDetector({ pauseMs: 200, startedAt: 0 })
    const results = runFrames(detector, () => 0, 3000)

    expect(detector.isCalibrated).toBe(true)
    expect(detector.hasSpoken).toBe(false)
    expect(results.every(result => result.decision === 'continue')).toBe(true)
    expect(detector.noiseFloor).toBeLessThan(0.002)
  })

  it('does not treat steady ambient noise as speech', () => {
    const detector = new SpeechActivityDetector({ pauseMs: 200, startedAt: 0 })
    const results = runFrames(detector, () => 0.02, 3000)

    expect(detector.isCalibrated).toBe(true)
    expect(detector.hasSpoken).toBe(false)
    expect(results.some(result => result.decision === 'pause')).toBe(false)
    expect(detector.noiseFloor).toBeGreaterThan(0.015)
    expect(detector.noiseFloor).toBeLessThanOrEqual(0.045)
  })

  it('tracks a rising auto-gain noise floor without treating it as speech', () => {
    const detector = new SpeechActivityDetector({ pauseMs: 200, startedAt: 0 })
    const results = runFrames(
      detector,
      elapsed => 0.005 + (0.03 * Math.min(elapsed, 4000)) / 4000,
      4000,
    )

    expect(detector.hasSpoken).toBe(false)
    expect(results.every(result => result.decision === 'continue')).toBe(true)
  })

  it('ignores an initial mic pop or TTS tail during warmup', () => {
    const detector = new SpeechActivityDetector({ pauseMs: 200, startedAt: 0 })
    const results = runFrames(detector, elapsed => (elapsed <= 100 ? 0.5 : 0), 2000)

    expect(detector.isCalibrated).toBe(true)
    expect(detector.hasSpoken).toBe(false)
    expect(results.some(result => result.decision === 'pause')).toBe(false)
    expect(detector.noiseFloor).toBeLessThan(0.02)
  })

  it('does not let isolated clicks accumulate into speech', () => {
    const detector = new SpeechActivityDetector({ pauseMs: 200, startedAt: 0 })
    const results = runFrames(
      detector,
      elapsed => (elapsed >= 300 && (elapsed - 300) % 200 === 0 ? 0.25 : 0),
      3000,
    )

    expect(detector.hasSpoken).toBe(false)
    expect(results.some(result => result.decision === 'pause')).toBe(false)
  })

  it('detects a short utterance and pauses once it ends', () => {
    const detector = new SpeechActivityDetector({ pauseMs: 200, startedAt: 0 })
    const results = runFrames(
      detector,
      elapsed => (elapsed >= 250 && elapsed <= 600 ? 0.15 : 0),
      2000,
    )

    expect(detector.hasSpoken).toBe(true)
    const firstPause = results.find(result => result.decision === 'pause')
    expect(firstPause?.at).toBe(800)
  })

  it('keeps speaking through soft continuation syllables using hysteresis', () => {
    const softFrames = new Set([600, 700, 800, 900, 1000, 1100, 1200])
    const detector = new SpeechActivityDetector({ pauseMs: 200, startedAt: 0 })
    const results = runFrames(
      detector,
      elapsed => {
        if (elapsed >= 250 && elapsed <= 500) return 0.15
        if (softFrames.has(elapsed)) return 0.022
        return 0
      },
      1600,
    )

    expect(detector.hasSpoken).toBe(true)
    const firstPause = results.find(result => result.decision === 'pause')
    expect(firstPause?.at).toBe(1400)
  })

  it('requires a full warmup before counting immediate speech', () => {
    const detector = new SpeechActivityDetector({ pauseMs: 1000, startedAt: 0 })

    expect(detector.processFrame(0.2, 0)).toBe('continue')
    expect(detector.processFrame(0.2, 200)).toBe('continue')
    expect(detector.isCalibrated).toBe(false)
    expect(detector.hasSpoken).toBe(false)

    expect(detector.processFrame(0.2, 250)).toBe('continue')
    expect(detector.isCalibrated).toBe(true)
    expect(detector.hasSpoken).toBe(false)

    expect(detector.processFrame(0.2, 300)).toBe('continue')
    expect(detector.processFrame(0.2, 350)).toBe('continue')
    expect(detector.processFrame(0.2, 400)).toBe('continue')
    expect(detector.processFrame(0.2, 450)).toBe('continue')
    expect(detector.hasSpoken).toBe(true)
  })

  it('shortens warmup when the no-speech timeout is short', () => {
    const detector = new SpeechActivityDetector({ pauseMs: 200, noSpeechTimeoutMs: 100, startedAt: 0 })

    expect(detector.processFrame(0, 0)).toBe('continue')
    expect(detector.processFrame(0, 40)).toBe('continue')
    expect(detector.isCalibrated).toBe(false)
    expect(detector.processFrame(0, 100)).toBe('no-speech')
    expect(detector.isCalibrated).toBe(true)
  })

  it('reports the no-speech timeout without processing frames', () => {
    const detector = new SpeechActivityDetector({ pauseMs: 200, noSpeechTimeoutMs: 1000, startedAt: 0 })

    expect(detector.checkTimeout(500)).toBe('continue')
    expect(detector.checkTimeout(1000)).toBe('no-speech')
  })

  it('ignores the timeout once speech has been detected', () => {
    const detector = new SpeechActivityDetector({ pauseMs: 5000, noSpeechTimeoutMs: 1000, startedAt: 0 })

    runFrames(detector, () => 0.2, 600)

    expect(detector.hasSpoken).toBe(true)
    expect(detector.checkTimeout(100000)).toBe('continue')
  })

  it('inherits the noise floor and skips warmup when asked', () => {
    const detector = new SpeechActivityDetector({
      pauseMs: 200,
      initialNoiseFloor: 0.03,
      skipWarmup: true,
      startedAt: 0,
    })

    expect(detector.isCalibrated).toBe(true)
    expect(detector.noiseFloor).toBe(0.03)

    const noiseResults = runFrames(detector, () => 0.03, 500)
    expect(noiseResults.every(result => result.decision === 'continue')).toBe(true)
    expect(detector.hasSpoken).toBe(false)

    const speechDetector = new SpeechActivityDetector({
      pauseMs: 200,
      initialNoiseFloor: 0.03,
      skipWarmup: true,
      startedAt: 0,
    })
    runFrames(speechDetector, () => 0.12, 300)
    expect(speechDetector.hasSpoken).toBe(true)
  })

  it('clamps an inherited noise floor to the ambient maximum', () => {
    const detector = new SpeechActivityDetector({
      pauseMs: 200,
      initialNoiseFloor: 1,
      skipWarmup: true,
      startedAt: 0,
    })

    expect(detector.noiseFloor).toBe(SpeechActivityDetector.MAX_AMBIENT_NOISE_FLOOR)
  })

  it('reports a speech candidate from the first loud frame and clears it after an unconfirmed gap', () => {
    const detector = new SpeechActivityDetector({ pauseMs: 200, startedAt: 0 })

    expect(detector.isSpeechCandidate).toBe(false)
    detector.processFrame(0, 0)
    detector.processFrame(0, 250)
    expect(detector.isSpeechCandidate).toBe(false)

    detector.processFrame(0.2, 300)
    expect(detector.isSpeechCandidate).toBe(true)
    expect(detector.hasSpoken).toBe(false)

    detector.processFrame(0, 350)
    detector.processFrame(0, 400)
    expect(detector.isSpeechCandidate).toBe(true)
    expect(detector.hasSpoken).toBe(false)

    detector.processFrame(0, 450)
    expect(detector.isSpeechCandidate).toBe(false)
  })

  it('keeps reporting a speech candidate once speech is confirmed', () => {
    const detector = new SpeechActivityDetector({ pauseMs: 5000, startedAt: 0 })

    runFrames(detector, elapsed => (elapsed >= 250 ? 0.2 : 0), 600)

    expect(detector.hasSpoken).toBe(true)
    expect(detector.isSpeechCandidate).toBe(true)

    detector.processFrame(0, 700)
    detector.processFrame(0, 900)
    expect(detector.isSpeechCandidate).toBe(true)
  })
})

describe('audioBufferHasSpeech', () => {
  it('rejects silence', () => {
    expect(audioBufferHasSpeech(createBuffer([createSignal(1000, () => 0)]))).toBe(false)
  })

  it('rejects steady room noise', () => {
    expect(audioBufferHasSpeech(createBuffer([createSignal(1000, () => 0.03)]))).toBe(false)
  })

  it('rejects a single click', () => {
    const signal = createSignal(1000, elapsed => (elapsed >= 200 && elapsed < 250 ? 0.9 : 0))
    expect(audioBufferHasSpeech(createBuffer([signal]))).toBe(false)
  })

  it('accepts real speech surrounded by silence', () => {
    const signal = createSignal(1500, elapsed => (elapsed >= 500 && elapsed < 900 ? 0.2 : 0))
    expect(audioBufferHasSpeech(createBuffer([signal]))).toBe(true)
  })

  it('accepts continuous speech', () => {
    expect(audioBufferHasSpeech(createBuffer([createSignal(1000, () => 0.15)]))).toBe(true)
  })

  it('accepts a tiny loud mock buffer', () => {
    expect(audioBufferHasSpeech(createBuffer([new Float32Array([0.5, 0.5, 0.5, 0.5])]))).toBe(true)
  })

  it('rejects a tiny silent mock buffer', () => {
    expect(audioBufferHasSpeech(createBuffer([new Float32Array([0, 0, 0, 0])]))).toBe(false)
  })

  it('uses the loudest channel when one channel is silent', () => {
    const silent = new Float32Array(SAMPLE_RATE)
    const active = createSignal(500, () => 0.2)
    expect(audioBufferHasSpeech(createBuffer([silent, active]))).toBe(true)
  })

  it('rejects buffers without channels', () => {
    expect(audioBufferHasSpeech({ numberOfChannels: 0, getChannelData: () => new Float32Array(0) })).toBe(false)
  })
})
