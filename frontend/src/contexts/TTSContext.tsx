import { useState, useRef, useCallback, useEffect, type ReactNode } from 'react'
import { z } from 'zod'
import { useSettings } from '@/hooks/useSettings'
import { useAuth } from '@/hooks/useAuth'
import { API_BASE_URL } from '@/config'
import {
  TTSContext,
  type TTSState,
  type TTSConfig,
  type TTSEndReason,
  type SpeakMessageOptions,
  type SpeechSentenceTarget,
  type ActiveSpeechHighlight,
  type SpeakTargetsOptions,
} from './tts-context'
import { sanitizeForTTS } from '@/lib/utils'
import { getWebSpeechSynthesizer, isWebSpeechSupported } from '@/lib/webSpeechSynthesizer'
import { splitIntoSentences } from '@/lib/speechSentences'
import { applySpeechHighlight, clearSpeechHighlight } from '@/lib/speechHighlight'

export {
  TTSContext,
  type TTSContextValue,
  type TTSState,
  type TTSConfig,
  type TTSEndReason,
  type SpeakMessageOptions,
  type SpeechSentenceTarget,
  type ActiveSpeechHighlight,
  type SpeakTargetsOptions,
  type SpeechSurfaceMode,
} from './tts-context'

const QUEUE_PAUSE_MS = 600
const PLAYBACK_BLOCKED_MESSAGE = 'Audio playback was blocked by the browser'
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YaAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA'

interface QueuedMessage {
  messageId: string
  text: string
}

interface SpeechRequest {
  onEnd?: (reason: TTSEndReason, error?: string) => void
}

const notAllowedErrorSchema = z.object({ name: z.literal('NotAllowedError') })

function isNotAllowedError(cause: unknown): boolean {
  return notAllowedErrorSchema.safeParse(cause).success
}

function playbackErrorMessage(cause: unknown, fallback: string): string {
  if (isNotAllowedError(cause)) return PLAYBACK_BLOCKED_MESSAGE
  return cause instanceof Error && cause.message ? cause.message : fallback
}

function validateConfigForSpeech(config: TTSConfig): string | null {
  if (!config.enabled) return 'TTS is not enabled'
  if (config.provider === 'builtin') {
    if (!isWebSpeechSupported()) return 'Web Speech API not supported in this browser'
    return null
  }
  if (!config.apiKey) return 'API key not configured'
  if (!config.voice || !config.model) return 'Voice or model not configured'
  return null
}

function buildTextTargets(text: string, sourceId?: string): SpeechSentenceTarget[] {
  const occurrences = new Map<string, number>()
  return splitIntoSentences(text).map((sentence) => {
    const occurrenceInElement = occurrences.get(sentence) ?? 0
    occurrences.set(sentence, occurrenceInElement + 1)
    return {
      text: sentence,
      matchText: sentence,
      element: null,
      sourceId,
      occurrenceInElement,
    }
  })
}

function splitBuiltinUtterance(text: string, maxLength = 200): string[] {
  if (text.length <= maxLength) return [text]
  const pieces: string[] = []
  let current = ''
  for (const word of text.split(/\s+/)) {
    if (word.length === 0) continue
    if (word.length > maxLength) {
      if (current) {
        pieces.push(current)
        current = ''
      }
      for (let index = 0; index < word.length; index += maxLength) {
        pieces.push(word.slice(index, index + maxLength))
      }
      continue
    }
    if (!current) {
      current = word
    } else if (current.length + 1 + word.length <= maxLength) {
      current = `${current} ${word}`
    } else {
      pieces.push(current)
      current = word
    }
  }
  if (current) pieces.push(current)
  return pieces
}

interface TTSProviderProps {
  children: ReactNode
}

export function TTSProvider({ children }: TTSProviderProps) {
  const { isAuthenticated } = useAuth()
  const { preferences } = useSettings('default', { enabled: isAuthenticated })
  const [state, setState] = useState<TTSState>('idle')
  const [error, setError] = useState<string | null>(null)
  const [currentText, setCurrentText] = useState<string | null>(null)
  const [originalText, setOriginalText] = useState<string | null>(null)
  const [activeMessageId, setActiveMessageId] = useState<string | null>(null)
  const [activeSourceId, setActiveSourceId] = useState<string | null>(null)
  const [activeHighlight, setActiveHighlight] = useState<ActiveSpeechHighlight | null>(null)
  const [sentenceIndex, setSentenceIndex] = useState(0)
  const [totalSentences, setTotalSentences] = useState(0)
  const [isPaused, setIsPaused] = useState(false)

  const abortControllerRef = useRef<AbortController | null>(null)
  const playerRef = useRef<HTMLAudioElement | null>(null)
  const unlockedRef = useRef(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const playbackIdRef = useRef(0)
  const sessionIdRef = useRef(0)
  const currentObjectUrlRef = useRef<string | null>(null)
  const chunksRef = useRef<string[]>([])
  const targetsRef = useRef<SpeechSentenceTarget[]>([])
  const chunkIndexRef = useRef(0)
  const chunkAudioRef = useRef<Map<number, Promise<Blob | null>>>(new Map())
  const resolvedAudioRef = useRef<Map<number, Blob>>(new Map())
  const activeConfigRef = useRef<TTSConfig | null>(null)
  const activeSourceIdRef = useRef<string | null>(null)
  const queueRef = useRef<QueuedMessage[]>([])
  const busyRef = useRef(false)
  const advanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const playMessageRef = useRef<((messageId: string, text: string) => Promise<boolean>) | null>(null)
  const speechRequestRef = useRef<SpeechRequest | null>(null)
  const activeProviderRef = useRef<TTSConfig['provider'] | null>(null)
  const pausedRef = useRef(false)

  const webSpeechSynthRef = useRef<ReturnType<typeof getWebSpeechSynthesizer> | null>(null)

  const ttsConfig = preferences?.tts
  const isBuiltin = ttsConfig?.provider === 'builtin'
  const isEnabled = (() => {
    if (!ttsConfig?.enabled) return false
    if (isBuiltin) {
      return isWebSpeechSupported()
    }
    return !!ttsConfig?.apiKey
  })()

  const canPrevious = totalSentences > 0 && sentenceIndex > 0
  const canNext = totalSentences > 0 && sentenceIndex < totalSentences - 1

  const getSynthesizer = useCallback(() => {
    if (!webSpeechSynthRef.current) {
      webSpeechSynthRef.current = getWebSpeechSynthesizer();
    }
    return webSpeechSynthRef.current;
  }, []);

  const getPlayer = useCallback((): HTMLAudioElement => {
    if (!playerRef.current) {
      playerRef.current = new Audio()
    }
    return playerRef.current
  }, [])

  const haltTransport = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.onended = null
      audioRef.current.onerror = null
      audioRef.current.pause()
      audioRef.current.removeAttribute('src')
      audioRef.current.load()
      audioRef.current = null
    }

    if (currentObjectUrlRef.current) {
      URL.revokeObjectURL(currentObjectUrlRef.current)
      currentObjectUrlRef.current = null
    }

    if (webSpeechSynthRef.current) {
      webSpeechSynthRef.current.stop()
      webSpeechSynthRef.current.clearCallbacks()
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
      abortControllerRef.current = null
    }
    chunkAudioRef.current.clear()
  }, [])

  const cleanup = useCallback(() => {
    haltTransport()
    resolvedAudioRef.current.clear()
    chunksRef.current = []
    targetsRef.current = []
    chunkIndexRef.current = 0
  }, [haltTransport])

  const settleSpeechRequest = useCallback((reason: TTSEndReason, error?: string) => {
    const request = speechRequestRef.current
    speechRequestRef.current = null
    request?.onEnd?.(reason, error)
  }, [])

  const beginSpeechRequest = useCallback((onEnd?: (reason: TTSEndReason, error?: string) => void) => {
    const previous = speechRequestRef.current
    speechRequestRef.current = { onEnd }
    previous?.onEnd?.('stopped', undefined)
  }, [])

  const clearAdvanceTimer = useCallback(() => {
    if (advanceTimerRef.current !== null) {
      clearTimeout(advanceTimerRef.current)
      advanceTimerRef.current = null
    }
  }, [])

  const clearQueue = useCallback(() => {
    queueRef.current = []
    clearAdvanceTimer()
  }, [clearAdvanceTimer])

  const publishHighlight = useCallback((index: number, isUserSkip: boolean) => {
    setSentenceIndex(index)
    setCurrentText(chunksRef.current[index] ?? null)
    const target = targetsRef.current[index] ?? null
    setActiveHighlight({
      sessionId: sessionIdRef.current,
      sentenceIndex: index,
      totalSentences: chunksRef.current.length,
      sentence: chunksRef.current[index] ?? '',
      target,
      sourceId: target?.sourceId ?? activeSourceIdRef.current,
      isUserSkip,
    })
  }, [])

  const resetPlayback = useCallback(() => {
    clearAdvanceTimer()
    playbackIdRef.current += 1
    sessionIdRef.current += 1
    cleanup()
    activeProviderRef.current = null
    activeConfigRef.current = null
    activeSourceIdRef.current = null
    pausedRef.current = false
    setIsPaused(false)
    setState('idle')
    setCurrentText(null)
    setOriginalText(null)
    setActiveMessageId(null)
    setActiveSourceId(null)
    setActiveHighlight(null)
    setSentenceIndex(0)
    setTotalSentences(0)
    setError(null)
  }, [cleanup, clearAdvanceTimer])

  const stop = useCallback(() => {
    settleSpeechRequest('stopped')
    clearQueue()
    busyRef.current = false
    resetPlayback()
  }, [clearQueue, resetPlayback, settleSpeechRequest])

  const failPlayback = useCallback((message: string, options?: { preserveRetry?: boolean }) => {
    if (!options?.preserveRetry) {
      resetPlayback()
      clearQueue()
      busyRef.current = false
      setError(message)
      setState('error')
      settleSpeechRequest('error', message)
      return
    }
    haltTransport()
    clearQueue()
    busyRef.current = false
    activeProviderRef.current = null
    pausedRef.current = false
    setIsPaused(false)
    setError(message)
    setState('error')
    settleSpeechRequest('error', message)
  }, [haltTransport, clearQueue, resetPlayback, settleSpeechRequest])

  const advanceQueue = useCallback((playbackId: number) => {
    if (playbackIdRef.current !== playbackId) return

    clearAdvanceTimer()
    const next = queueRef.current.shift()

    activeProviderRef.current = null
    activeSourceIdRef.current = null
    pausedRef.current = false
    setIsPaused(false)
    setState('idle')
    setCurrentText(null)
    setActiveMessageId(null)
    setActiveSourceId(null)
    setActiveHighlight(null)
    setSentenceIndex(0)
    setTotalSentences(0)

    if (!next) {
      chunksRef.current = []
      targetsRef.current = []
      chunkIndexRef.current = 0
      activeConfigRef.current = null
      resolvedAudioRef.current.clear()
      chunkAudioRef.current.clear()
      busyRef.current = false
      return
    }

    advanceTimerRef.current = setTimeout(() => {
      advanceTimerRef.current = null
      if (playbackIdRef.current !== playbackId) return
      void playMessageRef.current?.(next.messageId, next.text)
    }, QUEUE_PAUSE_MS)
  }, [clearAdvanceTimer])

  useEffect(() => {
    return () => {
      settleSpeechRequest('stopped')
      clearAdvanceTimer()
      queueRef.current = []
      busyRef.current = false
      playbackIdRef.current += 1
      cleanup()
      clearSpeechHighlight()
    }
  }, [cleanup, clearAdvanceTimer, settleSpeechRequest])

  useEffect(() => {
    applySpeechHighlight(activeHighlight)
  }, [activeHighlight])

  const synthesizeExternal = useCallback(async (text: string, signal: AbortSignal | undefined, playbackId: number): Promise<Blob | null> => {
    if (playbackIdRef.current !== playbackId) return null

    try {
      const response = await fetch(`${API_BASE_URL}/api/tts/synthesize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
        signal,
      })

      if (playbackIdRef.current !== playbackId) return null

      if (!response.ok) {
        let errorMessage = 'TTS request failed'
        try {
          const errorData = await response.json()
          errorMessage = errorData.error || errorData.details || errorMessage
        } catch {
          if (response.status === 401) errorMessage = 'Invalid API key'
          else if (response.status === 429) errorMessage = 'Rate limit exceeded'
          else if (response.status >= 500) errorMessage = 'Service unavailable'
        }
        throw new Error(errorMessage)
      }

      const contentType = response.headers.get('content-type')
      if (!contentType?.includes('audio')) {
        throw new Error('Invalid response from TTS service')
      }

      const blob = await response.blob()
      if (blob.size === 0) {
        throw new Error('Empty audio response')
      }

      if (playbackIdRef.current !== playbackId) return null

      return blob
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return null
      }
      throw err
    }
  }, [])

  const pruneAudioWindow = useCallback((centerIndex: number) => {
    for (const key of Array.from(resolvedAudioRef.current.keys())) {
      if (key < centerIndex - 2 || key > centerIndex + 2) {
        resolvedAudioRef.current.delete(key)
      }
    }
    for (const key of Array.from(chunkAudioRef.current.keys())) {
      if (key < centerIndex - 2 || key > centerIndex + 2) {
        chunkAudioRef.current.delete(key)
      }
    }
  }, [])

  const getChunkAudio = useCallback((index: number, playbackId: number): Promise<Blob | null> => {
    const resolved = resolvedAudioRef.current.get(index)
    if (resolved) return Promise.resolve(resolved)

    const existing = chunkAudioRef.current.get(index)
    if (existing) return existing

    const promise = synthesizeExternal(chunksRef.current[index], abortControllerRef.current?.signal, playbackId)
    chunkAudioRef.current.set(index, promise)
    void promise.then(
      (blob) => {
        if (chunkAudioRef.current.get(index) === promise) {
          chunkAudioRef.current.delete(index)
        }
        if (blob && playbackIdRef.current === playbackId) {
          resolvedAudioRef.current.set(index, blob)
        }
      },
      () => {
        if (chunkAudioRef.current.get(index) === promise) {
          chunkAudioRef.current.delete(index)
        }
      },
    )
    return promise
  }, [synthesizeExternal])

  const prefetchChunk = useCallback((index: number, playbackId: number) => {
    if (playbackIdRef.current !== playbackId) return
    if (index >= chunksRef.current.length) return
    if (resolvedAudioRef.current.has(index)) return
    if (chunkAudioRef.current.has(index)) return

    getChunkAudio(index, playbackId).catch(() => {})
  }, [getChunkAudio])

  const playExternalChunk = useCallback(async (index: number, playbackId: number, isUserSkip: boolean): Promise<void> => {
    if (playbackIdRef.current !== playbackId) return

    if (index >= chunksRef.current.length) {
      advanceQueue(playbackId)
      settleSpeechRequest('completed')
      return
    }

    chunkIndexRef.current = index
    const player = getPlayer()
    player.onended = null
    player.onerror = null
    pruneAudioWindow(index)
    publishHighlight(index, isUserSkip)

    try {
      if (!resolvedAudioRef.current.has(index) && !chunkAudioRef.current.has(index)) {
        setState('loading')
      }

      const blob = await getChunkAudio(index, playbackId)
      if (!blob || playbackIdRef.current !== playbackId) return

      prefetchChunk(index + 1, playbackId)

      const url = URL.createObjectURL(blob)
      currentObjectUrlRef.current = url
      audioRef.current = player

      player.onended = () => {
        if (playbackIdRef.current !== playbackId) return
        if (currentObjectUrlRef.current === url) {
          URL.revokeObjectURL(url)
          currentObjectUrlRef.current = null
        }
        if (audioRef.current === player) {
          audioRef.current = null
        }
        void playExternalChunk(index + 1, playbackId, false)
      }

      player.onerror = () => {
        if (playbackIdRef.current !== playbackId) return
        failPlayback('Audio playback failed', { preserveRetry: true })
      }

      player.src = url
      setState('playing')
      if (!pausedRef.current) {
        await player.play()
      }
    } catch (err) {
      if (playbackIdRef.current !== playbackId) return
      failPlayback(playbackErrorMessage(err, 'TTS failed'), { preserveRetry: true })
    }
  }, [advanceQueue, failPlayback, getChunkAudio, getPlayer, prefetchChunk, pruneAudioWindow, publishHighlight, settleSpeechRequest])

  const playBuiltinFrom = useCallback(async (
    startIndex: number,
    playbackId: number,
    config: TTSConfig,
    isUserSkip: boolean,
  ): Promise<void> => {
    const synth = getSynthesizer()
    const rate = config.speed || 1.0
    const voice = config.voice || undefined

    for (let index = startIndex; index < chunksRef.current.length; index += 1) {
      if (playbackIdRef.current !== playbackId) return
      chunkIndexRef.current = index
      publishHighlight(index, index === startIndex ? isUserSkip : false)
      try {
        setState('playing')
        for (const piece of splitBuiltinUtterance(chunksRef.current[index] ?? '')) {
          if (playbackIdRef.current !== playbackId) return
          await synth.speak(piece, {
            voice,
            rate,
          })
          if (playbackIdRef.current !== playbackId) return
        }
      } catch (err) {
        if (playbackIdRef.current !== playbackId) return
        if (err instanceof Error && err.message === 'Cancelled') return
        failPlayback(err instanceof Error && err.message ? err.message : 'TTS failed', { preserveRetry: true })
        return
      }
      if (playbackIdRef.current !== playbackId) return
    }

    if (playbackIdRef.current !== playbackId) return
    advanceQueue(playbackId)
    settleSpeechRequest('completed')
  }, [advanceQueue, failPlayback, getSynthesizer, publishHighlight, settleSpeechRequest])

  const startTargets = useCallback(async (
    targets: SpeechSentenceTarget[],
    config: TTSConfig,
    options: { sourceId: string | null; messageId: string | null; originalText: string },
  ): Promise<boolean> => {
    resetPlayback()
    activeConfigRef.current = config
    chunksRef.current = targets.map((target) => target.text)
    targetsRef.current = targets
    const sourceId = options.sourceId ?? targets[0]?.sourceId ?? null
    activeSourceIdRef.current = sourceId
    setActiveSourceId(sourceId)
    setTotalSentences(chunksRef.current.length)
    busyRef.current = true
    const playbackId = playbackIdRef.current
    setError(null)
    setOriginalText(options.originalText)
    setActiveMessageId(options.messageId)

    if (config.provider === 'builtin') {
      activeProviderRef.current = 'builtin'
      setState('loading')
      const synth = getSynthesizer()
      await synth.waitForVoices()
      if (playbackIdRef.current !== playbackId) return false
      synth.clearCallbacks()
      void playBuiltinFrom(0, playbackId, config, false)
      return true
    }

    activeProviderRef.current = 'external'
    abortControllerRef.current = new AbortController()
    void playExternalChunk(0, playbackId, false)
    return true
  }, [getSynthesizer, playBuiltinFrom, playExternalChunk, resetPlayback])

  const jumpToSentence = useCallback((nextIndex: number, isUserSkip: boolean) => {
    if (nextIndex < 0 || nextIndex >= chunksRef.current.length) return
    const provider = activeProviderRef.current ?? activeConfigRef.current?.provider ?? null
    const config = activeConfigRef.current
    if (!provider || !config) return

    playbackIdRef.current += 1
    haltTransport()
    pruneAudioWindow(nextIndex)
    const playbackId = playbackIdRef.current
    pausedRef.current = false
    setIsPaused(false)
    setError(null)
    busyRef.current = true
    activeProviderRef.current = provider
    setState('loading')

    if (provider === 'external') {
      abortControllerRef.current = new AbortController()
      void playExternalChunk(nextIndex, playbackId, isUserSkip)
      return
    }

    void playBuiltinFrom(nextIndex, playbackId, config, isUserSkip)
  }, [haltTransport, playBuiltinFrom, playExternalChunk, pruneAudioWindow])

  const buildStoredConfig = useCallback((): TTSConfig | null => {
    if (!ttsConfig) return null

    return {
      enabled: ttsConfig.enabled ?? false,
      provider: ttsConfig.provider ?? 'external',
      endpoint: ttsConfig.endpoint ?? '',
      apiKey: ttsConfig.apiKey ?? '',
      voice: ttsConfig.voice ?? '',
      model: ttsConfig.model ?? '',
      speed: ttsConfig.speed ?? 1.0,
    }
  }, [ttsConfig])

  const playWithConfig = useCallback(async (text: string, config: TTSConfig, messageId: string | null = null): Promise<boolean> => {
    const configError = validateConfigForSpeech(config)
    if (configError) {
      failPlayback(configError)
      return false
    }

    if (config.provider === 'builtin' && !text?.trim()) {
      failPlayback('No text provided')
      return false
    }

    const sanitizedText = sanitizeForTTS(text)

    if (!sanitizedText?.trim()) {
      failPlayback('No readable content after sanitization')
      return false
    }

    const targets = buildTextTargets(sanitizedText, messageId ?? undefined)
    if (targets.length === 0) {
      failPlayback('No readable content after sanitization')
      return false
    }

    return startTargets(targets, config, {
      sourceId: messageId,
      messageId,
      originalText: text,
    })
  }, [failPlayback, startTargets])

  const playMessage = useCallback(async (messageId: string, text: string): Promise<boolean> => {
    const config = buildStoredConfig()

    if (!config) {
      failPlayback('TTS is not configured')
      return false
    }

    return playWithConfig(text, config, messageId)
  }, [buildStoredConfig, playWithConfig, failPlayback])

  useEffect(() => {
    playMessageRef.current = playMessage
  }, [playMessage])

  const speakWithConfig = useCallback(async (text: string, config: TTSConfig): Promise<boolean> => {
    clearQueue()
    beginSpeechRequest()
    return playWithConfig(text, config)
  }, [clearQueue, beginSpeechRequest, playWithConfig])

  const speakMessage = useCallback(async (
    messageId: string,
    text: string,
    options?: SpeakMessageOptions,
  ): Promise<boolean> => {
    clearQueue()
    beginSpeechRequest(options?.onEnd)
    return playMessage(messageId, text)
  }, [clearQueue, beginSpeechRequest, playMessage])

  const speak = useCallback(async (text: string): Promise<boolean> => {
    clearQueue()
    beginSpeechRequest()

    const config = buildStoredConfig()

    if (!config) {
      failPlayback('TTS is not configured')
      return false
    }

    return playWithConfig(text, config)
  }, [clearQueue, beginSpeechRequest, buildStoredConfig, playWithConfig, failPlayback])

  const speakTargets = useCallback(async (
    targets: SpeechSentenceTarget[],
    options?: SpeakTargetsOptions,
  ): Promise<boolean> => {
    clearQueue()
    beginSpeechRequest(options?.onEnd)

    const validTargets: SpeechSentenceTarget[] = []
    for (const target of targets) {
      const sanitized = sanitizeForTTS(target.text).trim()
      const text = sanitized || target.text.trim()
      if (!text) continue
      validTargets.push(text === target.text ? target : { ...target, text })
    }

    if (validTargets.length === 0) {
      failPlayback('No readable content after sanitization')
      return false
    }

    const config = buildStoredConfig()

    if (!config) {
      failPlayback('TTS is not configured')
      return false
    }

    const configError = validateConfigForSpeech(config)
    if (configError) {
      failPlayback(configError)
      return false
    }

    return startTargets(validTargets, config, {
      sourceId: options?.sourceId ?? null,
      messageId: null,
      originalText: validTargets.map((target) => target.text).join(' '),
    })
  }, [clearQueue, beginSpeechRequest, buildStoredConfig, failPlayback, startTargets])

  const nextSentence = useCallback(() => {
    if (chunkIndexRef.current >= chunksRef.current.length - 1) return
    jumpToSentence(chunkIndexRef.current + 1, true)
  }, [jumpToSentence])

  const previousSentence = useCallback(() => {
    if (chunkIndexRef.current <= 0) return
    jumpToSentence(chunkIndexRef.current - 1, true)
  }, [jumpToSentence])

  const retry = useCallback(() => {
    if (state !== 'error') return
    if (chunksRef.current.length === 0) return
    if (!activeConfigRef.current) return
    chunkAudioRef.current.delete(chunkIndexRef.current)
    resolvedAudioRef.current.delete(chunkIndexRef.current)
    jumpToSentence(chunkIndexRef.current, false)
  }, [state, jumpToSentence])

  const pause = useCallback(() => {
    if (pausedRef.current) return

    const provider = activeProviderRef.current
    if (!provider) return

    if (provider === 'builtin') {
      getSynthesizer().pause()
    } else {
      audioRef.current?.pause()
    }

    pausedRef.current = true
    setIsPaused(true)
  }, [getSynthesizer])

  const resume = useCallback(() => {
    if (!pausedRef.current) return

    pausedRef.current = false
    setIsPaused(false)

    if (activeProviderRef.current === 'builtin') {
      getSynthesizer().resume()
      return
    }

    const audio = audioRef.current
    if (!audio) return

    void audio.play().catch((cause: unknown) => {
      failPlayback(playbackErrorMessage(cause, 'TTS failed'), { preserveRetry: true })
    })
  }, [getSynthesizer, failPlayback])

  const unlock = useCallback(() => {
    if (isBuiltin) return
    if (unlockedRef.current) return
    if (audioRef.current || busyRef.current) return

    const player = getPlayer()
    player.onended = null
    player.onerror = null
    player.src = SILENT_WAV_DATA_URI

    void player.play().then(() => {
      unlockedRef.current = true
      if (audioRef.current !== null) return
      if (player.src !== SILENT_WAV_DATA_URI) return
      player.pause()
      player.removeAttribute('src')
      player.load()
    }).catch(() => {})
  }, [isBuiltin, getPlayer])

  const queueMessage = useCallback((messageId: string, text: string) => {
    if (messageId === activeMessageId || queueRef.current.some((item) => item.messageId === messageId)) {
      return
    }

    if (busyRef.current) {
      queueRef.current.push({ messageId, text })
      return
    }

    void playMessage(messageId, text)
  }, [activeMessageId, playMessage])

  const value = {
    speak,
    speakWithConfig,
    speakMessage,
    speakTargets,
    queueMessage,
    nextSentence,
    previousSentence,
    retry,
    stop,
    pause,
    resume,
    unlock,
    state,
    error,
    currentText,
    originalText,
    activeMessageId,
    activeSourceId,
    activeHighlight,
    sentenceIndex,
    totalSentences,
    canPrevious,
    canNext,
    isEnabled,
    isPlaying: state === 'playing',
    isLoading: state === 'loading',
    isIdle: state === 'idle',
    isPaused,
  }

  return (
    <TTSContext.Provider value={value}>
      {children}
    </TTSContext.Provider>
  )
}
