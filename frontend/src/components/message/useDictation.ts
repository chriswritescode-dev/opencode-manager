import { useCallback, useContext, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { TTSContext } from '@/contexts/tts-context'
import { useSTT } from '@/hooks/useSTT'
import { showToast } from '@/lib/toast'
import { dictationGesture, initialDictationGesture, type DictationGestureEvent, type DictationPhase } from './dictationGesture'

const FINISH_TIMEOUT_MS = 30_000
const MIN_HOLD_RECORDING_MS = 150

export function useDictation(userId = 'default') {
  const {
    transcript,
    interimTranscript,
    isRecording,
    isStarting,
    isProcessing,
    isError,
    error,
    isEnabled,
    isSupported,
    isExternalProvider,
    startRecording,
    stopRecording,
    abortRecording,
    clear,
  } = useSTT(userId)
  const tts = useContext(TTSContext)
  const stopTts = tts?.stop
  const textRef = useRef('')
  const pendingRef = useRef<((text: string) => void) | null>(null)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastErrorRef = useRef<string | null>(null)
  const startedHereRef = useRef(false)
  const abortRecordingRef = useRef(abortRecording)
  abortRecordingRef.current = abortRecording

  const settle = useCallback((text: string) => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
      timeoutRef.current = null
    }
    const resolve = pendingRef.current
    pendingRef.current = null
    resolve?.(text)
  }, [])

  useEffect(() => {
    const spoken = transcript.trim()
    const interim = isExternalProvider ? '' : interimTranscript.trim()
    const text = spoken || interim
    textRef.current = text
    if (!pendingRef.current) return
    if (text !== '' || (!isProcessing && !isRecording && !isStarting)) settle(text)
  }, [transcript, interimTranscript, isExternalProvider, isProcessing, isRecording, isStarting, settle])

  useEffect(() => {
    if (isError && pendingRef.current) settle('')
  }, [isError, settle])

  useEffect(() => {
    if (!isError || !error) {
      lastErrorRef.current = null
      return
    }
    if (lastErrorRef.current === error) return
    lastErrorRef.current = error
    showToast.error(error)
  }, [isError, error])

  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current)
      if (startedHereRef.current) abortRecordingRef.current()
    }
  }, [])

  useEffect(() => {
    if (!isRecording) return
    return () => {
      startedHereRef.current = false
    }
  }, [isRecording])

  const start = useCallback((): Promise<boolean> => {
    stopTts?.()
    clear()
    textRef.current = ''
    startedHereRef.current = true
    return startRecording()
  }, [clear, startRecording, stopTts])

  const finish = useCallback((): Promise<string> => {
    return new Promise<string>((resolve) => {
      pendingRef.current = resolve
      if (!isRecording && !isStarting && !isProcessing) {
        settle(textRef.current)
        return
      }
      if (isRecording || isStarting) {
        stopRecording()
      }
      timeoutRef.current = setTimeout(() => settle(textRef.current), FINISH_TIMEOUT_MS)
    })
  }, [isRecording, isStarting, isProcessing, settle, stopRecording])

  const cancel = useCallback(() => {
    settle('')
    abortRecording()
  }, [abortRecording, settle])

  const reset = useCallback(() => {
    settle('')
    clear()
    textRef.current = ''
  }, [clear, settle])

  return {
    transcript,
    interimTranscript,
    isRecording,
    isStarting,
    isProcessing,
    isEnabled,
    isSupported,
    start,
    finish,
    cancel,
    reset,
  }
}

export interface UseDictationGestureOptions {
  onInsert: (text: string) => void
  onSend: (text: string) => void
  disabled?: boolean
  userId?: string
}

export function useDictationGesture({ onInsert, onSend, disabled, userId }: UseDictationGestureOptions) {
  const [dictationPhase, setDictationPhase] = useState<DictationPhase>('idle')
  const dictationGestureRef = useRef(initialDictationGesture)
  const dictationRecordingStartedAtRef = useRef(0)
  const {
    start: startDictation,
    finish: finishDictation,
    cancel: abortDictation,
    isProcessing,
    isStarting,
    isRecording,
    isEnabled,
    isSupported,
  } = useDictation(userId)

  useEffect(() => {
    if (isRecording) {
      if (dictationRecordingStartedAtRef.current === 0) {
        dictationRecordingStartedAtRef.current = Date.now()
      }
    } else {
      dictationRecordingStartedAtRef.current = 0
    }
  }, [isRecording])

  const applyDictationGesture = useCallback((event: DictationGestureEvent) => {
    const result = dictationGesture(dictationGestureRef.current, event)
    dictationGestureRef.current = result.state
    setDictationPhase(result.state.phase)
    return result.action
  }, [])

  const completeDictation = useCallback((mode: 'send' | 'insert') => {
    applyDictationGesture({ type: 'stop' })
    void finishDictation().then((text) => {
      if (mode === 'send') onSend(text)
      else onInsert(text)
    }).catch(() => undefined)
  }, [applyDictationGesture, finishDictation, onInsert, onSend])

  const cancelDictation = useCallback(() => {
    applyDictationGesture({ type: 'cancel' })
    abortDictation()
  }, [applyDictationGesture, abortDictation])

  const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled || isProcessing || isStarting) return
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    const action = applyDictationGesture({ type: 'press', x: event.clientX, y: event.clientY, at: Date.now() })
    if (action === 'start') {
      void startDictation().then((started) => {
        if (!started) applyDictationGesture({ type: 'reset' })
      })
    }
  }, [applyDictationGesture, disabled, isProcessing, isStarting, startDictation])

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const action = applyDictationGesture({ type: 'move', x: event.clientX, y: event.clientY })
    if (action === 'cancel') abortDictation()
  }, [applyDictationGesture, abortDictation])

  const handlePointerUp = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const result = dictationGesture(dictationGestureRef.current, {
      type: 'release',
      x: event.clientX,
      y: event.clientY,
      at: Date.now(),
    })
    if (
      result.action === 'send' &&
      (isStarting || !isRecording || Date.now() - dictationRecordingStartedAtRef.current < MIN_HOLD_RECORDING_MS)
    ) {
      applyDictationGesture({ type: 'lock' })
      return
    }
    dictationGestureRef.current = result.state
    setDictationPhase(result.state.phase)
    if (result.action === 'send') completeDictation('send')
    else if (result.action === 'cancel') abortDictation()
  }, [applyDictationGesture, completeDictation, abortDictation, isRecording, isStarting])

  const handlePointerCancel = useCallback(() => {
    applyDictationGesture({ type: 'cancel' })
    abortDictation()
  }, [applyDictationGesture, abortDictation])

  const handleLostPointerCapture = useCallback(() => {
    const phase = dictationGestureRef.current.phase
    if (phase === 'pressing' || phase === 'holding') {
      applyDictationGesture({ type: 'lock' })
    }
  }, [applyDictationGesture])

  const isActiveGesture = dictationPhase === 'pressing' || dictationPhase === 'holding'
  const isListening = isRecording || isStarting || isActiveGesture
  const isTranscribing = isProcessing && !isStarting && !isActiveGesture

  return {
    isLocked: dictationPhase === 'locked',
    isProcessing: isTranscribing,
    isListening,
    isEnabled,
    isSupported,
    micProps: {
      disabled: Boolean(disabled),
      isProcessing: isTranscribing,
      isListening,
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerUp,
      onPointerCancel: handlePointerCancel,
      onLostPointerCapture: handleLostPointerCapture,
    },
    scopeBarProps: {
      onCancel: cancelDictation,
      onStop: () => completeDictation('insert'),
      onSend: () => completeDictation('send'),
    },
  }
}
