import { useState, useEffect, useRef, useCallback } from 'react'
import { useSettings } from '@/hooks/useSettings'
import { getWebSpeechRecognizer, isWebRecognitionSupported, appendTranscriptSegment, type SpeechRecognitionOptions, type SpeechRecognitionResult, type RecognitionState, type SttEndpointingOptions, type SttEndOfSpeechReason } from '@/lib/webSpeechRecognizer'
import { AudioRecorder } from '@/lib/audioRecorder'
import { sttApi } from '@/api/stt'
import { FetchError } from '@/api/fetchWrapper'
import { DEFAULT_STT_CONFIG, type STTConfig } from '@/api/types/settings'

const STT_START_TIMEOUT_MS = 10_000
const MAX_CONTINUATION_GRACE_MS = 350

function continuationGraceMsFor(pauseMs: number): number {
  return Math.min(MAX_CONTINUATION_GRACE_MS, Math.floor(pauseMs / 2))
}

function stitchSegments(segments: ReadonlyMap<number, string>): string {
  return Array.from(segments.keys())
    .sort((a, b) => a - b)
    .reduce((acc, key) => {
      const segment = segments.get(key) ?? ''
      return segment ? appendTranscriptSegment(acc, segment) : acc
    }, '')
}

export interface SttAvailability {
  isEnabled: boolean
  isSupported: boolean
}

const WHISPER_NON_SPEECH_PATTERN = /^(?:\[(?:blank[_ ]audio|silence|music|noise|applause|laughter|inaudible|no[_ ]speech|background[_ ]noise|static|sigh|cough)\s*\]|\((?:blank[_ ]audio|silence|music|noise|applause|laughter|inaudible|no[_ ]speech|background[_ ]noise|static|sigh|cough)\s*\)|♪[^♪]*♪|\s)+$/i

export function sanitizeExternalSttTranscript(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return ''
  if (WHISPER_NON_SPEECH_PATTERN.test(trimmed)) return ''
  if (!/[\p{L}\p{N}]/u.test(trimmed)) return ''
  return trimmed
}

function resolveSttAvailability(config: STTConfig): SttAvailability {
  const isExternalProvider = config.provider === 'external'
  return {
    isEnabled: config.enabled,
    isSupported: isExternalProvider ? AudioRecorder.isSupported() : isWebRecognitionSupported(),
  }
}

export function useSttAvailability(): SttAvailability {
  const { preferences } = useSettings()
  return resolveSttAvailability(preferences?.stt ?? DEFAULT_STT_CONFIG)
}

export interface StartRecordingOptions {
  endpointing?: SttEndpointingOptions
  onEndOfSpeech?: (reason: SttEndOfSpeechReason, finalText: string) => void
}

export function useSTT(userId = 'default') {
  const { preferences } = useSettings(userId)
  const [isRecording, setIsRecording] = useState(false)
  const [isStarting, setIsStarting] = useState(false)
  const [isProcessing, setIsProcessing] = useState(false)
  const [isError, setIsError] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [transcript, setTranscript] = useState('')
  const [interimTranscript, setInterimTranscript] = useState('')
  const [state, setState] = useState<RecognitionState>('idle')
  const [isEndpointing, setIsEndpointing] = useState(false)

  const recognizer = useRef(getWebSpeechRecognizer())
  const audioRecorder = useRef<AudioRecorder | null>(null)
  const userIdRef = useRef(userId)
  const errorTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastProcessedBlobRef = useRef<Blob | null>(null)
  const startupTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const startOpIdRef = useRef(0)
  const recorderConfiguredRef = useRef(false)
  const interimRafRef = useRef<number | null>(null)
  const pendingInterimRef = useRef<string>('')
  const externalEndOfSpeechRef = useRef<((reason: SttEndOfSpeechReason, finalText: string) => void) | null>(null)
  const externalEndpointedRef = useRef(false)
  const pendingSegmentsRef = useRef(0)
  const segmentSeqRef = useRef(0)
  const segmentResultsRef = useRef<Map<number, string>>(new Map())
  const sawTranscribedSegmentRef = useRef(false)
  const continuationSpeakingRef = useRef(false)
  const continuationGraceUntilRef = useRef(0)
  const continuationGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activeAbortControllersRef = useRef<Set<AbortController>>(new Set())
  const externalGraceMsRef = useRef(0)
  
  useEffect(() => {
    userIdRef.current = userId
  }, [userId])

  const config = preferences?.stt ?? DEFAULT_STT_CONFIG
  const isExternalProvider = config.provider === 'external'
  const { isEnabled, isSupported } = resolveSttAvailability(config)

  const flashError = useCallback((message: string) => {
    setIsError(true)
    setError(message)
    if (errorTimeoutRef.current) clearTimeout(errorTimeoutRef.current)
    errorTimeoutRef.current = setTimeout(() => {
      setIsError(false)
      setError(null)
      errorTimeoutRef.current = null
    }, 3000)
  }, [])

  const resetToIdle = useCallback((clearInterim = false) => {
    setIsRecording(false)
    setIsStarting(false)
    setIsProcessing(false)
    setIsEndpointing(false)
    setState('idle')
    if (clearInterim) setInterimTranscript('')
  }, [])

  const clearContinuationGraceTimer = useCallback(() => {
    if (continuationGraceTimerRef.current !== null) {
      clearTimeout(continuationGraceTimerRef.current)
      continuationGraceTimerRef.current = null
    }
  }, [])

  const clearExternalTurnState = useCallback(() => {
    clearContinuationGraceTimer()
    externalEndOfSpeechRef.current = null
    externalEndpointedRef.current = false
    pendingSegmentsRef.current = 0
    segmentSeqRef.current = 0
    segmentResultsRef.current.clear()
    sawTranscribedSegmentRef.current = false
    continuationSpeakingRef.current = false
    continuationGraceUntilRef.current = 0
    externalGraceMsRef.current = 0
  }, [clearContinuationGraceTimer])

  const tryFinalizeExternalTurn = useCallback(() => {
    if (!externalEndpointedRef.current) return
    if (pendingSegmentsRef.current > 0) return
    if (continuationSpeakingRef.current) return

    const remainingGrace = continuationGraceUntilRef.current - Date.now()
    if (remainingGrace > 0) {
      if (continuationGraceTimerRef.current === null) {
        continuationGraceTimerRef.current = setTimeout(() => {
          continuationGraceTimerRef.current = null
          tryFinalizeExternalTurn()
        }, remainingGrace)
      }
      return
    }

    const cb = externalEndOfSpeechRef.current
    const finalText = stitchSegments(segmentResultsRef.current)
    const hadTranscribed = sawTranscribedSegmentRef.current

    clearExternalTurnState()
    setIsEndpointing(false)
    setIsProcessing(false)
    setInterimTranscript('')
    setState('idle')
    audioRecorder.current?.commitTurn()

    if (finalText !== '' || hadTranscribed) {
      cb?.('pause', finalText)
    } else {
      cb?.('no-speech', '')
    }
  }, [clearExternalTurnState])

  useEffect(() => {
    if (!isEnabled || isExternalProvider) {
      return
    }

    if (!isWebRecognitionSupported()) {
      return
    }

    const rec = recognizer.current

    rec.onResult((result: SpeechRecognitionResult) => {
      setIsProcessing(false)
      setTranscript((prev) => appendTranscriptSegment(prev, result.transcript))
    })

    rec.onInterimResult((interim: string) => {
      pendingInterimRef.current = interim.trim()
      if (interimRafRef.current != null) return
      interimRafRef.current = requestAnimationFrame(() => {
        interimRafRef.current = null
        setInterimTranscript(pendingInterimRef.current)
      })
    })

    rec.onError((errorMessage: string) => {
      setIsProcessing(false)
      setIsRecording(false)
      flashError(errorMessage)
    })

    rec.onEnd(() => {
      resetToIdle()
    })

    rec.onStart(() => {
      setIsStarting(false)
      setIsRecording(true)
      setIsProcessing(false)
      setState('listening')
      setInterimTranscript('')
    })

    return () => {
      rec.clearCallbacks()
      if (interimRafRef.current != null) {
        cancelAnimationFrame(interimRafRef.current)
        interimRafRef.current = null
      }
    }
  }, [isEnabled, isExternalProvider, flashError, resetToIdle])

  const setupAudioRecorder = useCallback((recorder: AudioRecorder) => {
    recorder.setOnStateChange((recState) => {
      if (recState === 'recording') {
        setIsStarting(false)
        setIsRecording(true)
        setIsProcessing(false)
        setState('listening')
        setInterimTranscript('Recording...')
      } else if (recState === 'stopped') {
        setIsRecording(false)
      } else if (recState === 'error') {
        resetToIdle()
      } else if (recState === 'idle') {
        setState('idle')
      }
    })

    recorder.setOnError((errorMessage) => {
      setIsProcessing(false)
      setIsRecording(false)
      flashError(errorMessage)
    })

    recorder.setOnNoSpeech(() => {
      if (externalEndpointedRef.current) {
        pendingSegmentsRef.current = Math.max(0, pendingSegmentsRef.current - 1)
        tryFinalizeExternalTurn()
        return
      }
      if (activeAbortControllersRef.current.size > 0) {
        setIsRecording(false)
        setIsStarting(false)
        setIsEndpointing(false)
        return
      }
      resetToIdle(true)
    })

    recorder.setOnDataAvailable(async (blob) => {
      if (lastProcessedBlobRef.current === blob) {
        return
      }
      lastProcessedBlobRef.current = blob

      const isEndpointedSegment = externalEndpointedRef.current
      const seq = segmentSeqRef.current++

      setInterimTranscript('Processing...')
      setIsProcessing(true)

      const controller = new AbortController()
      activeAbortControllersRef.current.add(controller)

      try {
        const result = await sttApi.transcribe(
          blob,
          userIdRef.current || 'default',
          controller.signal
        )

        const nextText = sanitizeExternalSttTranscript(result.text)
        if (isEndpointedSegment) {
          segmentResultsRef.current.set(seq, nextText)
          sawTranscribedSegmentRef.current = true
          const stitched = stitchSegments(segmentResultsRef.current)
          if (stitched !== '') {
            setTranscript(stitched)
          }
          pendingSegmentsRef.current = Math.max(0, pendingSegmentsRef.current - 1)
          if (externalEndpointedRef.current) {
            if (continuationSpeakingRef.current && pendingSegmentsRef.current === 0) {
              setIsProcessing(false)
              setState('listening')
              setInterimTranscript('Recording...')
            } else if (pendingSegmentsRef.current === 0) {
              setInterimTranscript('')
            }
            tryFinalizeExternalTurn()
          } else {
            setInterimTranscript('')
          }
        } else {
          segmentResultsRef.current.set(seq, nextText)
          if (segmentResultsRef.current.size > 1) {
            const stitched = stitchSegments(segmentResultsRef.current)
            if (stitched !== '') {
              setTranscript(stitched)
            }
          } else if (nextText !== '') {
            setTranscript((prev) => appendTranscriptSegment(prev, nextText))
          }
          setInterimTranscript('')
        }
      } catch (err) {
        if (err instanceof Error && (
          err.name === 'CanceledError' ||
          (err instanceof FetchError && (err.code === 'CANCELED' || err.statusCode === 499))
        )) {
          return
        }

        if (externalEndpointedRef.current) {
          clearExternalTurnState()
          setIsEndpointing(false)
          audioRecorder.current?.abort()
        }

        flashError(err instanceof Error ? err.message : 'Transcription failed')
      } finally {
        activeAbortControllersRef.current.delete(controller)
        if (
          !externalEndpointedRef.current &&
          activeAbortControllersRef.current.size === 0 &&
          audioRecorder.current?.getState() !== 'recording'
        ) {
          setIsProcessing(false)
          setState('idle')
        }
      }
    })
  }, [flashError, resetToIdle, clearExternalTurnState, tryFinalizeExternalTurn])

  const ensureAudioRecorder = useCallback((): AudioRecorder => {
    if (!audioRecorder.current) {
      audioRecorder.current = new AudioRecorder()
    }
    if (!recorderConfiguredRef.current) {
      setupAudioRecorder(audioRecorder.current)
      recorderConfiguredRef.current = true
    }
    return audioRecorder.current
  }, [setupAudioRecorder])

  const disposeAudioRecorder = useCallback(() => {
    if (audioRecorder.current) {
      audioRecorder.current.dispose()
      audioRecorder.current = null
    }
    recorderConfiguredRef.current = false
  }, [])

  useEffect(() => {
    const controllers = activeAbortControllersRef.current
    return () => {
      clearExternalTurnState()
      controllers.forEach((controller) => controller.abort())
      controllers.clear()
      disposeAudioRecorder()
    }
  }, [isEnabled, isExternalProvider, disposeAudioRecorder, clearExternalTurnState])

  const clearStartupTimeout = useCallback(() => {
    if (startupTimeoutRef.current) {
      clearTimeout(startupTimeoutRef.current)
      startupTimeoutRef.current = null
    }
  }, [])

  const abortAndResetOnTimeout = useCallback(() => {
    if (isExternalProvider) {
      disposeAudioRecorder()
    } else {
      recognizer.current.abort()
    }
    resetToIdle()
    setIsError(true)
    setError('Microphone start timed out')
  }, [isExternalProvider, disposeAudioRecorder, resetToIdle])

  const runStartupWithTimeout = useCallback(
    async (startup: () => Promise<void>, startOpId: number): Promise<boolean> => {
      try {
        const startupPromise = startup()
        const timeoutPromise = new Promise<never>((_, reject) => {
          startupTimeoutRef.current = setTimeout(() => {
            if (startOpIdRef.current !== startOpId) return
            reject(new Error('Microphone start timed out'))
          }, STT_START_TIMEOUT_MS)
        })

        await Promise.race([startupPromise, timeoutPromise])
        clearStartupTimeout()
        if (startOpIdRef.current !== startOpId) return false
        setIsStarting(false)

        return true
      } catch (err) {
        clearStartupTimeout()
        if (startOpIdRef.current !== startOpId) return false
        setIsStarting(false)
        setIsProcessing(false)
        if (err instanceof Error && err.message === 'Microphone start timed out') {
          abortAndResetOnTimeout()
          return false
        }
        setIsError(true)
        setError(err instanceof Error ? err.message : 'Failed to start recording')
        return false
      }
    },
    [clearStartupTimeout, abortAndResetOnTimeout],
  )

  const startRecording = useCallback(async (options?: StartRecordingOptions): Promise<boolean> => {
    if (!isSupported) {
      setError('Speech recognition is not supported in this browser')
      setIsError(true)
      return false
    }

    if (!isEnabled) {
      setError('Speech recognition is not enabled')
      setIsError(true)
      return false
    }

    const endpointing = options?.endpointing
    const onEndOfSpeech = endpointing ? options?.onEndOfSpeech : undefined

    setTranscript('')
    setInterimTranscript('')
    setIsError(false)
    setError(null)
    setIsEndpointing(Boolean(endpointing))
    lastProcessedBlobRef.current = null

    const startOpId = ++startOpIdRef.current
    clearStartupTimeout()
    setIsStarting(true)

    if (isExternalProvider) {
      const recorder = ensureAudioRecorder()

      clearExternalTurnState()
      externalEndOfSpeechRef.current = onEndOfSpeech ?? null
      externalGraceMsRef.current = endpointing ? continuationGraceMsFor(endpointing.pauseMs) : 0

      setIsProcessing(true)
      const started = await runStartupWithTimeout(
        () => recorder.start(endpointing ? {
          endpointing,
          holdContinuation: true,
          onEndOfSpeech: (reason: SttEndOfSpeechReason) => {
            const cb = externalEndOfSpeechRef.current
            if (!cb) return
            if (reason === 'pause') {
              externalEndpointedRef.current = true
              pendingSegmentsRef.current += 1
              continuationGraceUntilRef.current = Date.now() + externalGraceMsRef.current
              clearContinuationGraceTimer()
              setIsProcessing(true)
              return
            }
            clearExternalTurnState()
            setIsEndpointing(false)
            cb('no-speech', '')
          },
          onContinuationStateChange: (nextState) => {
            if (!externalEndpointedRef.current) return
            if (nextState === 'speaking') {
              continuationSpeakingRef.current = true
              clearContinuationGraceTimer()
              if (pendingSegmentsRef.current === 0) {
                setIsProcessing(false)
                setState('listening')
                setInterimTranscript('Recording...')
              }
              return
            }
            continuationSpeakingRef.current = false
            tryFinalizeExternalTurn()
          },
        } : undefined),
        startOpId,
      )
      if (started) {
        setIsProcessing(false)
      } else if (startOpIdRef.current === startOpId) {
        setIsEndpointing(false)
        clearExternalTurnState()
      }
      return started
    } else {
      const recognitionOptions: SpeechRecognitionOptions = {
        language: config.language,
        interimResults: true,
        maxAlternatives: 1,
      }

      if (endpointing) {
        recognitionOptions.inactivityTimeoutMs = endpointing.pauseMs
        recognitionOptions.endpointing = endpointing
      }

      if (onEndOfSpeech) {
        recognitionOptions.onEndOfSpeech = (reason, finalText) => {
          if (finalText) setTranscript(finalText)
          onEndOfSpeech(reason, finalText)
        }
      }

      setIsProcessing(true)
      const started = await runStartupWithTimeout(() => recognizer.current.start(recognitionOptions), startOpId)
      if (!started && startOpIdRef.current === startOpId) {
        setIsEndpointing(false)
      }
      return started
    }
  }, [isSupported, isEnabled, isExternalProvider, config.language, clearStartupTimeout, ensureAudioRecorder, runStartupWithTimeout, clearExternalTurnState, clearContinuationGraceTimer, tryFinalizeExternalTurn])

  const stopRecording = useCallback(() => {
    externalEndOfSpeechRef.current = null
    externalEndpointedRef.current = false
    continuationSpeakingRef.current = false
    clearContinuationGraceTimer()
    setIsEndpointing(false)
    if (isExternalProvider && audioRecorder.current) {
      if (audioRecorder.current.getState() !== 'recording') {
        return
      }
      setIsProcessing(true)
      audioRecorder.current.stop()
    } else {
      setIsProcessing(true)
      recognizer.current.stop()
    }
  }, [isExternalProvider, clearContinuationGraceTimer])

  const abortRecording = useCallback(() => {
    clearExternalTurnState()
    if (isExternalProvider && audioRecorder.current) {
      audioRecorder.current.abort()
    } else {
      recognizer.current.abort()
    }

    activeAbortControllersRef.current.forEach((controller) => controller.abort())
    activeAbortControllersRef.current.clear()

    setTranscript('')
    resetToIdle(true)
  }, [isExternalProvider, resetToIdle, clearExternalTurnState])

  const reset = useCallback(() => {
    clearExternalTurnState()
    activeAbortControllersRef.current.forEach((controller) => controller.abort())
    activeAbortControllersRef.current.clear()
    setTranscript('')
    setIsError(false)
    setError(null)
    resetToIdle(true)
  }, [resetToIdle, clearExternalTurnState])

  const clear = useCallback(() => {
    setTranscript('')
    setInterimTranscript('')
  }, [])

  useEffect(() => {
    return () => {
      if (errorTimeoutRef.current) clearTimeout(errorTimeoutRef.current)
      clearStartupTimeout()
    }
  }, [clearStartupTimeout])

  return {
    isRecording,
    isStarting,
    isProcessing,
    isError,
    error,
    transcript,
    interimTranscript,
    state,
    isEndpointing,
    isSupported,
    isEnabled,
    isExternalProvider,
    startRecording,
    stopRecording,
    abortRecording,
    reset,
    clear,
  }
}
