import { useState, useEffect, useRef, useCallback } from 'react'
import { useSettings } from '@/hooks/useSettings'
import { getWebSpeechRecognizer, isWebRecognitionSupported, appendTranscriptSegment, type SpeechRecognitionOptions, type SpeechRecognitionResult, type RecognitionState, type SttEndpointingOptions, type SttEndOfSpeechReason } from '@/lib/webSpeechRecognizer'
import { AudioRecorder } from '@/lib/audioRecorder'
import { sttApi } from '@/api/stt'
import { FetchError } from '@/api/fetchWrapper'
import { DEFAULT_STT_CONFIG, type STTConfig } from '@/api/types/settings'

const STT_START_TIMEOUT_MS = 10_000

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
  const abortControllerRef = useRef<AbortController | null>(null)
  const userIdRef = useRef(userId)
  const errorTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastProcessedBlobRef = useRef<Blob | null>(null)
  const startupTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const startOpIdRef = useRef(0)
  const recorderConfiguredRef = useRef(false)
  const isStartingRef = useRef(false)
  const interimRafRef = useRef<number | null>(null)
  const pendingInterimRef = useRef<string>('')
  const externalEndOfSpeechRef = useRef<((reason: SttEndOfSpeechReason, finalText: string) => void) | null>(null)
  const externalEndpointedRef = useRef(false)
  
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
    isStartingRef.current = false
    setIsProcessing(false)
    setIsEndpointing(false)
    setState('idle')
    if (clearInterim) setInterimTranscript('')
  }, [])

  useEffect(() => {
    if (!isEnabled || isExternalProvider) {
      return
    }

    if (!isWebRecognitionSupported()) {
      return
    }

    const rec = recognizer.current

    const unsubscribeResult = rec.onResult((result: SpeechRecognitionResult) => {
      setIsProcessing(false)
      setTranscript((prev) => appendTranscriptSegment(prev, result.transcript))
    })

    const unsubscribeInterimResult = rec.onInterimResult((interim: string) => {
      pendingInterimRef.current = interim.trim()
      if (interimRafRef.current != null) return
      interimRafRef.current = requestAnimationFrame(() => {
        interimRafRef.current = null
        setInterimTranscript(pendingInterimRef.current)
      })
    })

    const unsubscribeError = rec.onError((errorMessage: string) => {
      setIsProcessing(false)
      setIsRecording(false)
      flashError(errorMessage)
    })

    const unsubscribeEnd = rec.onEnd(() => {
      resetToIdle()
    })

    const unsubscribeStart = rec.onStart(() => {
      setIsStarting(false)
      isStartingRef.current = false
      setIsRecording(true)
      setIsProcessing(false)
      setState('listening')
      setInterimTranscript('')
    })

    return () => {
      unsubscribeResult()
      unsubscribeInterimResult()
      unsubscribeError()
      unsubscribeStart()
      unsubscribeEnd()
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
        isStartingRef.current = false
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
      if (externalEndpointedRef.current && externalEndOfSpeechRef.current) {
        const cb = externalEndOfSpeechRef.current
        externalEndOfSpeechRef.current = null
        externalEndpointedRef.current = false
        setIsEndpointing(false)
        cb('no-speech', '')
      }
      resetToIdle(true)
    })

    recorder.setOnDataAvailable(async (blob) => {
      if (lastProcessedBlobRef.current === blob) {
        return
      }
      lastProcessedBlobRef.current = blob
      
      setInterimTranscript('Processing...')
      setIsProcessing(true)
      
      try {
        abortControllerRef.current = new AbortController()
        const result = await sttApi.transcribe(
          blob,
          userIdRef.current || 'default',
          abortControllerRef.current.signal
        )
        
        const nextText = sanitizeExternalSttTranscript(result.text)
        if (nextText !== '') {
          setTranscript((prev) => appendTranscriptSegment(prev, nextText))
        }
        setInterimTranscript('')
        if (externalEndpointedRef.current) {
          const cb = externalEndOfSpeechRef.current
          externalEndOfSpeechRef.current = null
          externalEndpointedRef.current = false
          setIsEndpointing(false)
          cb?.('pause', nextText)
        }
      } catch (err) {
        externalEndOfSpeechRef.current = null
        externalEndpointedRef.current = false
        setIsEndpointing(false)
        if (err instanceof Error && (
          err.name === 'CanceledError' ||
          (err instanceof FetchError && (err.code === 'CANCELED' || err.statusCode === 499))
        )) {
          return
        }
        
        flashError(err instanceof Error ? err.message : 'Transcription failed')
      } finally {
        setIsProcessing(false)
        setState('idle')
        abortControllerRef.current = null
      }
    })
  }, [flashError, resetToIdle])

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
    return () => {
      disposeAudioRecorder()
    }
  }, [isEnabled, isExternalProvider, disposeAudioRecorder])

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
        isStartingRef.current = false

        return true
      } catch (err) {
        clearStartupTimeout()
        if (startOpIdRef.current !== startOpId) return false
        setIsStarting(false)
        isStartingRef.current = false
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
    isStartingRef.current = true

    if (isExternalProvider) {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
        abortControllerRef.current = null
      }
      const recorder = ensureAudioRecorder()

      externalEndOfSpeechRef.current = onEndOfSpeech ?? null
      externalEndpointedRef.current = false

      setIsProcessing(true)
      const started = await runStartupWithTimeout(
        () => recorder.start(endpointing ? {
          endpointing,
          onEndOfSpeech: (reason: SttEndOfSpeechReason) => {
            const cb = externalEndOfSpeechRef.current
            if (!cb) return
            if (reason === 'pause') {
              externalEndpointedRef.current = true
              setIsProcessing(true)
              return
            }
            externalEndOfSpeechRef.current = null
            externalEndpointedRef.current = false
            setIsEndpointing(false)
            cb('no-speech', '')
          },
        } : undefined),
        startOpId,
      )
      if (started) {
        setIsProcessing(false)
      } else if (startOpIdRef.current === startOpId) {
        setIsEndpointing(false)
        externalEndOfSpeechRef.current = null
        externalEndpointedRef.current = false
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
  }, [isSupported, isEnabled, isExternalProvider, config.language, clearStartupTimeout, ensureAudioRecorder, runStartupWithTimeout])

  const stopRecording = useCallback(() => {
    externalEndOfSpeechRef.current = null
    externalEndpointedRef.current = false
    if (isExternalProvider) {
      if (isStartingRef.current) {
        startOpIdRef.current += 1
        clearStartupTimeout()
        audioRecorder.current?.abort()
        isStartingRef.current = false
        resetToIdle(true)
        return
      }
      if (!audioRecorder.current || audioRecorder.current.getState() !== 'recording') {
        return
      }
      setIsProcessing(true)
      audioRecorder.current.stop()
      return
    }
    setIsProcessing(true)
    recognizer.current.stop()
  }, [clearStartupTimeout, isExternalProvider, resetToIdle])

  const abortRecording = useCallback(() => {
    externalEndOfSpeechRef.current = null
    externalEndpointedRef.current = false
    if (isExternalProvider && audioRecorder.current) {
      audioRecorder.current.abort()
    } else {
      recognizer.current.abort()
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
      abortControllerRef.current = null
    }

    setTranscript('')
    resetToIdle(true)
  }, [isExternalProvider, resetToIdle])

  const reset = useCallback(() => {
    externalEndOfSpeechRef.current = null
    externalEndpointedRef.current = false
    setTranscript('')
    setIsError(false)
    setError(null)
    resetToIdle(true)
  }, [resetToIdle])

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
