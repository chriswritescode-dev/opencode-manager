import { useCallback, useContext, useEffect, useRef } from 'react'
import { TTSContext } from '@/contexts/tts-context'
import { useSTT } from '@/hooks/useSTT'
import { showToast } from '@/lib/toast'

const FINISH_TIMEOUT_MS = 30_000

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

  const start = useCallback(async () => {
    stopTts?.()
    clear()
    textRef.current = ''
    startedHereRef.current = true
    await startRecording()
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
