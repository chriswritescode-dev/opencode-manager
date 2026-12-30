import { act, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RefObject } from 'react'
import type { FetchRoute, FetchRouteResult } from '@/test/fetchFake'
import { renderHookWithProviders } from '@/test/render'
import { installObjectUrl } from '@/test/browserFakes'
import { makeSettingsResponse, makeUserPreferences } from '@/test/fixtures/api'
import { DEFAULT_TTS_CONFIG } from '@/api/types/settings'
import { useTTS } from '@/hooks/useTTS'
import { useSpeechSurfaceStore } from '@/stores/speechSurfaceStore'
import { useSpeakVisibleMessages } from '../useSpeakVisibleMessages'

const SYNTHESIZE_ROUTE = '/api/tts/synthesize'

const enabledTtsSettings: FetchRoute = {
  method: 'GET',
  path: '/api/settings',
  respond: () => ({
    json: makeSettingsResponse({
      preferences: makeUserPreferences({
        tts: { ...DEFAULT_TTS_CONFIG, enabled: true, provider: 'external', apiKey: 'test-key' },
      }),
    }),
  }),
}

class FakeAudio {
  static instances: FakeAudio[] = []
  src = ''
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  play = vi.fn(async () => undefined)
  pause = vi.fn()
  load = vi.fn()
  removeAttribute = vi.fn((name: string) => {
    if (name === 'src') this.src = ''
  })

  constructor(src?: string) {
    if (src !== undefined) this.src = src
    FakeAudio.instances.push(this)
  }
}

function audioReply(): FetchRouteResult {
  return {
    status: 200,
    headers: { 'Content-Type': 'audio/mpeg' },
    blob: new Blob(['audio'], { type: 'audio/mpeg' }),
  }
}

function createMessageContainer(messages: Array<{ id: string; paragraph: string }>): HTMLDivElement {
  const container = document.createElement('div')
  for (const message of messages) {
    const messageElement = document.createElement('div')
    messageElement.dataset.messageId = message.id
    const body = document.createElement('div')
    body.dataset.speechRole = 'assistant'
    const paragraph = document.createElement('p')
    paragraph.textContent = message.paragraph
    body.appendChild(paragraph)
    messageElement.appendChild(body)
    container.appendChild(messageElement)
  }
  return container
}

function createOverlay(paragraphs: string[]): HTMLDivElement {
  const overlay = document.createElement('div')
  for (const text of paragraphs) {
    const paragraph = document.createElement('p')
    paragraph.textContent = text
    overlay.appendChild(paragraph)
  }
  return overlay
}

const mountedContainers: HTMLElement[] = []

function attach(element: HTMLElement): HTMLElement {
  document.body.appendChild(element)
  mountedContainers.push(element)
  return element
}

function registerOverlay(id: string, element: HTMLElement, priority: number): void {
  useSpeechSurfaceStore.getState().registerSurface({
    id,
    getElement: () => element,
    mode: 'overlay',
    priority,
    modal: true,
  })
}

function player(): FakeAudio {
  const instance = FakeAudio.instances[0]
  if (!instance) throw new Error('expected the shared audio player to exist')
  return instance
}

function renderSpeak(container: HTMLElement, routes: FetchRoute[], bottomInset = 0) {
  attach(container)
  const containerRef: RefObject<HTMLElement | null> = { current: container }
  const rendered = renderHookWithProviders(
    () => {
      const tts = useTTS()
      return { speakVisible: useSpeakVisibleMessages(containerRef, bottomInset), tts }
    },
    { theme: false, tts: true, fetchRoutes: routes },
  )

  const speakVisible = async () => {
    await act(async () => {
      rendered.result.current.speakVisible()
      await Promise.resolve()
    })
  }

  return { ...rendered, speakVisible }
}

beforeEach(() => {
  FakeAudio.instances = []
  useSpeechSurfaceStore.getState().reset()
  vi.stubGlobal('Audio', FakeAudio)
  installObjectUrl()
})

afterEach(() => {
  for (const container of mountedContainers) {
    container.remove()
  }
  mountedContainers.length = 0
  useSpeechSurfaceStore.getState().reset()
})

describe('useSpeakVisibleMessages', () => {
  it('speaks visible assistant sentences from the session container with inline highlighting', async () => {
    const container = createMessageContainer([
      { id: 'a1', paragraph: 'First sentence. Second sentence.' },
    ])
    const { result, fetchFake, speakVisible } = renderSpeak(container, [
      enabledTtsSettings,
      { method: 'POST', path: SYNTHESIZE_ROUTE, respond: audioReply },
    ])

    await waitFor(() => expect(result.current.tts.isEnabled).toBe(true))
    await speakVisible()

    const paragraph = container.querySelector('p')
    await waitFor(() =>
      expect(fetchFake.findRequests('POST', SYNTHESIZE_ROUTE)[0]?.body).toEqual({
        text: 'First sentence.',
      }),
    )
    expect(result.current.tts.activeSourceId).toBe('session-main')
    expect(paragraph).toHaveAttribute('data-tts-active-block', 'true')
    expect(paragraph).toHaveAttribute('data-tts-active-sentence', 'First sentence.')

    await act(async () => {
      player().onended?.()
      await Promise.resolve()
    })

    await waitFor(() => expect(result.current.tts.sentenceIndex).toBe(1))
    expect(fetchFake.findRequests('POST', SYNTHESIZE_ROUTE).map((request) => request.body)).toEqual([
      { text: 'First sentence.' },
      { text: 'Second sentence.' },
    ])
    expect(paragraph).toHaveAttribute('data-tts-active-sentence', 'Second sentence.')
  })

  it('reads the topmost registered overlay surface instead of the session container', async () => {
    const sessionContainer = createMessageContainer([
      { id: 'a1', paragraph: 'Session background text.' },
    ])
    const lowerOverlay = attach(createOverlay(['Lower overlay text.']))
    const topOverlay = attach(createOverlay(['Top overlay first.', 'Top overlay second.']))
    registerOverlay('lower-overlay', lowerOverlay, 5)
    registerOverlay('top-overlay', topOverlay, 10)

    const { result, fetchFake, speakVisible } = renderSpeak(sessionContainer, [
      enabledTtsSettings,
      { method: 'POST', path: SYNTHESIZE_ROUTE, respond: audioReply },
    ])

    await waitFor(() => expect(result.current.tts.isEnabled).toBe(true))
    await speakVisible()

    await waitFor(() =>
      expect(fetchFake.findRequests('POST', SYNTHESIZE_ROUTE)[0]?.body).toEqual({
        text: 'Top overlay first.',
      }),
    )
    expect(result.current.tts.activeSourceId).toBe('top-overlay')
    expect(topOverlay.querySelector('p')).toHaveAttribute('data-tts-active-block', 'true')
    expect(lowerOverlay.querySelector('p')).not.toHaveAttribute('data-tts-active-block', 'true')
    expect(sessionContainer.querySelector('p')).not.toHaveAttribute('data-tts-active-block', 'true')
  })

  it('stops playback instead of restarting it while speaking', async () => {
    const container = createMessageContainer([{ id: 'a1', paragraph: 'Hello world.' }])
    const { result, fetchFake, speakVisible } = renderSpeak(container, [
      enabledTtsSettings,
      { method: 'POST', path: SYNTHESIZE_ROUTE, respond: audioReply },
    ])

    await waitFor(() => expect(result.current.tts.isEnabled).toBe(true))
    await speakVisible()
    await waitFor(() => expect(result.current.tts.isPlaying).toBe(true))

    await speakVisible()

    expect(result.current.tts.isPlaying).toBe(false)
    expect(player().pause).toHaveBeenCalled()
    expect(fetchFake.findRequests('POST', SYNTHESIZE_ROUTE)).toHaveLength(1)
  })

  it('does nothing when TTS is disabled', async () => {
    const container = createMessageContainer([{ id: 'a1', paragraph: 'Hello world.' }])
    const { fetchFake, speakVisible, result } = renderSpeak(container, [])

    await waitFor(() => expect(result.current.tts.isEnabled).toBe(false))
    await speakVisible()

    expect(fetchFake.findRequests('POST', SYNTHESIZE_ROUTE)).toHaveLength(0)
  })

  it('shows one error toast after shortcut-started playback fails', async () => {
    const container = createMessageContainer([{ id: 'a1', paragraph: 'Hello world.' }])
    const { result, fetchFake, speakVisible } = renderSpeak(container, [
      enabledTtsSettings,
      { method: 'POST', path: SYNTHESIZE_ROUTE, respond: () => ({ status: 500, json: { error: 'Service down' } }) },
    ])

    await waitFor(() => expect(result.current.tts.isEnabled).toBe(true))
    await speakVisible()

    expect(await screen.findByText('Service down')).toBeInTheDocument()

    await act(async () => {
      void result.current.tts.speak('another attempt')
      await Promise.resolve()
    })
    await waitFor(() => expect(fetchFake.findRequests('POST', SYNTHESIZE_ROUTE)).toHaveLength(2))

    expect(screen.getAllByText('Service down')).toHaveLength(1)
  })

  it('does not toast when playback returns to idle before failing', async () => {
    const container = createMessageContainer([{ id: 'a1', paragraph: 'Hello world.' }])
    let failNext = false
    const { result, fetchFake, speakVisible } = renderSpeak(container, [
      enabledTtsSettings,
      {
        method: 'POST',
        path: SYNTHESIZE_ROUTE,
        respond: () => (failNext ? { status: 500, json: { error: 'Service down' } } : audioReply()),
      },
    ])

    await waitFor(() => expect(result.current.tts.isEnabled).toBe(true))
    await speakVisible()
    await waitFor(() => expect(result.current.tts.isPlaying).toBe(true))

    act(() => {
      result.current.tts.stop()
    })
    await waitFor(() => expect(result.current.tts.state).toBe('idle'))

    failNext = true
    await act(async () => {
      void result.current.tts.speak('later failure')
      await Promise.resolve()
    })
    await waitFor(() => expect(result.current.tts.state).toBe('error'))

    expect(fetchFake.findRequests('POST', SYNTHESIZE_ROUTE)).toHaveLength(2)
    expect(screen.queryByText('Service down')).toBeNull()
  })
})
