import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useRef } from 'react'
import type { ReactNode } from 'react'
import type { UserPreferences } from '@/api/types/settings'
import { installSpeechSynthesis } from '@/test/browserFakes'
import { makeSettingsResponse, makeUserPreferences } from '@/test/fixtures/api'
import { renderWithProviders } from '@/test/render'
import { TTSProvider } from '@/contexts/TTSContext'
import { useTTS } from '@/hooks/useTTS'
import type { TTSContextValue } from '@/contexts/tts-context'
import { useSpeechSurfaceStore } from '@/stores/speechSurfaceStore'
import { SpeechToggleButton, type SpeechToggleButtonProps } from './SpeechToggleButton'

const speech = installSpeechSynthesis(['Test Voice'])
const UtteranceConstructor = globalThis.SpeechSynthesisUtterance

interface ValueRef<T> {
  current: T
}

const ttsRef: ValueRef<TTSContextValue | null> = { current: null }

function Consumer() {
  ttsRef.current = useTTS()
  return null
}

function ttsPreferences(enabled = true): UserPreferences {
  return makeUserPreferences({
    tts: {
      enabled,
      provider: 'builtin',
      autoPlay: false,
      endpoint: '',
      apiKey: '',
      voice: 'Test Voice',
      model: '',
      speed: 1,
    },
  })
}

function ToggleHarness({
  surfaceId,
  mode,
  requireSession,
  containerTestId,
  children,
}: {
  surfaceId: string
  mode?: SpeechToggleButtonProps['mode']
  requireSession?: boolean
  containerTestId?: string
  children: ReactNode
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  return (
    <div data-testid={containerTestId}>
      <SpeechToggleButton
        surfaceId={surfaceId}
        mode={mode}
        requireSession={requireSession}
        getContainer={() => containerRef.current}
      />
      <div ref={containerRef}>{children}</div>
    </div>
  )
}

function renderTts(ui: ReactNode, options: { enabled?: boolean } = {}) {
  return renderWithProviders(
    <TTSProvider>
      <Consumer />
      {ui}
    </TTSProvider>,
    {
      tts: false,
      fetchRoutes: [
        {
          method: 'GET',
          path: '/api/settings',
          respond: () => ({ json: makeSettingsResponse({ preferences: ttsPreferences(options.enabled ?? true) }) }),
        },
      ],
    },
  )
}

async function waitForTtsReady(
  queryClient: ReturnType<typeof renderWithProviders>['queryClient'],
  enabled = true,
): Promise<void> {
  await waitFor(() => expect(queryClient.getQueryData(['settings', 'default'])).toBeDefined())
  await waitFor(() => expect(ttsRef.current?.isEnabled).toBe(enabled))
}

beforeEach(() => {
  vi.stubGlobal('speechSynthesis', speech)
  vi.stubGlobal('SpeechSynthesisUtterance', UtteranceConstructor)
  useSpeechSurfaceStore.getState().reset()
  ttsRef.current = null
  speech.spoken.length = 0
  speech.cancel.mockClear()
  speech.pause.mockClear()
  speech.resume.mockClear()
})

describe('SpeechToggleButton', () => {
  it('is hidden when TTS is disabled', async () => {
    act(() => {
      useSpeechSurfaceStore.getState().enterSession()
    })
    const { queryClient } = renderTts(
      <ToggleHarness surfaceId="overlay-1" mode="overlay">
        <p>Readable text.</p>
      </ToggleHarness>,
      { enabled: false },
    )
    await waitForTtsReady(queryClient, false)

    expect(screen.queryByTestId('speech-toggle-button')).not.toBeInTheDocument()
  })

  it('is hidden outside a session by default', async () => {
    const { queryClient } = renderTts(
      <ToggleHarness surfaceId="overlay-1" mode="overlay">
        <p>Readable text.</p>
      </ToggleHarness>,
    )
    await waitForTtsReady(queryClient)

    expect(screen.queryByTestId('speech-toggle-button')).not.toBeInTheDocument()
  })

  it('is visible inside a session when TTS is enabled', async () => {
    act(() => {
      useSpeechSurfaceStore.getState().enterSession()
    })
    const { queryClient } = renderTts(
      <ToggleHarness surfaceId="overlay-1" mode="overlay">
        <p>Readable text.</p>
      </ToggleHarness>,
    )
    await waitForTtsReady(queryClient)

    const button = await screen.findByTestId('speech-toggle-button')
    expect(button).toHaveAttribute('aria-label', 'Read aloud')
    expect(button).toHaveAttribute('aria-pressed', 'false')
    expect(button).toHaveAttribute('data-tts-chrome', 'true')
  })

  it('shows only on the topmost modal surface when overlays are registered', async () => {
    act(() => {
      const store = useSpeechSurfaceStore.getState()
      store.enterSession()
      store.registerSurface({
        id: 'main',
        getElement: () => null,
        mode: 'session-messages',
        priority: 0,
        modal: false,
      })
      store.registerSurface({
        id: 'modal-a',
        getElement: () => null,
        mode: 'overlay',
        priority: 10,
        modal: true,
      })
    })
    const { queryClient } = renderTts(
      <>
        <ToggleHarness surfaceId="main" mode="session-messages" containerTestId="surface-main">
          <div data-message-id="m1">
            <p>Main text.</p>
          </div>
        </ToggleHarness>
        <ToggleHarness surfaceId="modal-a" mode="overlay" containerTestId="surface-modal-a">
          <p>Modal A text.</p>
        </ToggleHarness>
        <ToggleHarness surfaceId="modal-b" mode="overlay" containerTestId="surface-modal-b">
          <p>Modal B text.</p>
        </ToggleHarness>
      </>,
    )
    await waitForTtsReady(queryClient)

    expect(screen.queryAllByTestId('speech-toggle-button')).toHaveLength(1)
    expect(
      within(screen.getByTestId('surface-modal-a')).getByTestId('speech-toggle-button'),
    ).toBeInTheDocument()
    expect(
      within(screen.getByTestId('surface-main')).queryByTestId('speech-toggle-button'),
    ).not.toBeInTheDocument()
    expect(
      within(screen.getByTestId('surface-modal-b')).queryByTestId('speech-toggle-button'),
    ).not.toBeInTheDocument()

    act(() => {
      useSpeechSurfaceStore.getState().registerSurface({
        id: 'modal-b',
        getElement: () => null,
        mode: 'overlay',
        priority: 10,
        modal: true,
      })
    })

    expect(screen.queryAllByTestId('speech-toggle-button')).toHaveLength(1)
    expect(
      within(screen.getByTestId('surface-modal-b')).getByTestId('speech-toggle-button'),
    ).toBeInTheDocument()
    expect(
      within(screen.getByTestId('surface-modal-a')).queryByTestId('speech-toggle-button'),
    ).not.toBeInTheDocument()
  })

  it('starts reading visible targets and highlights the first sentence', async () => {
    act(() => {
      useSpeechSurfaceStore.getState().enterSession()
    })
    const { queryClient } = renderTts(
      <ToggleHarness surfaceId="overlay-1" mode="overlay">
        <p>First overlay sentence. Second overlay sentence.</p>
      </ToggleHarness>,
    )
    await waitForTtsReady(queryClient)

    fireEvent.click(await screen.findByRole('button', { name: 'Read aloud' }))

    await waitFor(() => expect(ttsRef.current?.isPlaying).toBe(true))
    expect(ttsRef.current?.activeSourceId).toBe('overlay-1')
    expect(speech.spoken.map((entry) => entry.text)).toEqual(['First overlay sentence.'])
    await waitFor(() => expect(document.querySelector('[data-tts-active-block="true"]')).not.toBeNull())
    expect(document.querySelector('[data-tts-active-block="true"]')?.textContent).toContain(
      'First overlay sentence.',
    )
    const stopButton = screen.getByRole('button', { name: 'Stop reading' })
    expect(stopButton).toHaveAttribute('aria-pressed', 'true')
    expect(stopButton).toHaveAttribute('title', 'Stop reading')
  })

  it('stops playback when clicked again while reading', async () => {
    act(() => {
      useSpeechSurfaceStore.getState().enterSession()
    })
    const { queryClient } = renderTts(
      <ToggleHarness surfaceId="overlay-1" mode="overlay">
        <p>First overlay sentence.</p>
      </ToggleHarness>,
    )
    await waitForTtsReady(queryClient)

    fireEvent.click(await screen.findByRole('button', { name: 'Read aloud' }))
    await waitFor(() => expect(ttsRef.current?.isPlaying).toBe(true))

    fireEvent.click(await screen.findByRole('button', { name: 'Stop reading' }))

    await waitFor(() => expect(ttsRef.current?.isIdle).toBe(true))
    expect(ttsRef.current?.activeSourceId).toBeNull()
    expect(await screen.findByRole('button', { name: 'Read aloud' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('switches playback to another overlay when its speaker button is clicked', async () => {
    act(() => {
      useSpeechSurfaceStore.getState().enterSession()
    })
    const { queryClient } = renderTts(
      <>
        <ToggleHarness surfaceId="overlay-1" mode="overlay" containerTestId="surface-1">
          <p>First surface text.</p>
        </ToggleHarness>
        <ToggleHarness surfaceId="overlay-2" mode="overlay" containerTestId="surface-2">
          <p>Second surface text.</p>
        </ToggleHarness>
      </>,
    )
    await waitForTtsReady(queryClient)

    fireEvent.click(
      within(screen.getByTestId('surface-1')).getByRole('button', { name: 'Read aloud' }),
    )
    await waitFor(() => expect(ttsRef.current?.isPlaying).toBe(true))
    expect(ttsRef.current?.activeSourceId).toBe('overlay-1')

    fireEvent.click(
      within(screen.getByTestId('surface-2')).getByRole('button', { name: 'Read aloud' }),
    )

    await waitFor(() => expect(ttsRef.current?.activeSourceId).toBe('overlay-2'))
    await waitFor(() => expect(ttsRef.current?.currentText).toBe('Second surface text.'))
    expect(ttsRef.current?.isPlaying).toBe(true)
    expect(
      within(screen.getByTestId('surface-1')).getByRole('button', { name: 'Read aloud' }),
    ).toBeInTheDocument()
    expect(
      within(screen.getByTestId('surface-2')).getByRole('button', { name: 'Stop reading' }),
    ).toBeInTheDocument()
  })

  it('shows a toast when the container has no readable text', async () => {
    act(() => {
      useSpeechSurfaceStore.getState().enterSession()
    })
    const { queryClient } = renderTts(
      <ToggleHarness surfaceId="overlay-1" mode="overlay">
        <button type="button">Only a button</button>
      </ToggleHarness>,
    )
    await waitForTtsReady(queryClient)

    fireEvent.click(await screen.findByRole('button', { name: 'Read aloud' }))

    expect(await screen.findByText('Nothing readable on screen')).toBeInTheDocument()
    expect(ttsRef.current?.isIdle).toBe(true)
    expect(speech.spoken).toHaveLength(0)
  })
})
