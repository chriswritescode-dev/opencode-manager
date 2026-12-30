import { z } from 'zod'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { TTSConfig } from '@opencode-manager/shared'
import type { UserPreferences } from '@/api/types/settings'
import { installAudio, installObjectUrl, installSpeechSynthesis } from '@/test/browserFakes'
import type { FetchRouteResult, RecordedFetchRequest } from '@/test/fetchFake'
import { makeSettingsResponse, makeUserPreferences } from '@/test/fixtures/api'
import { renderWithProviders } from '@/test/render'
import { TTSProvider } from '@/contexts/TTSContext'
import { useTTS } from '@/hooks/useTTS'
import type { TTSContextValue } from '@/contexts/tts-context'
import { useSpeechSurfaceStore } from '@/stores/speechSurfaceStore'
import { GlobalSpeechPlayerBar, TextToSpeechMiniBar } from './TextToSpeechMiniBar'

const speech = installSpeechSynthesis(['Test Voice'])
const UtteranceConstructor = globalThis.SpeechSynthesisUtterance
const reply = 'Hello from the reply.'

interface ValueRef<T> {
  current: T
}

const ttsRef: ValueRef<TTSContextValue | null> = { current: null }

function Consumer() {
  ttsRef.current = useTTS()
  return null
}

function ttsPreferences(provider: TTSConfig['provider'] = 'builtin'): UserPreferences {
  return makeUserPreferences({
    tts: {
      enabled: true,
      provider,
      autoPlay: false,
      endpoint: '',
      apiKey: provider === 'external' ? 'test-key' : '',
      voice: 'Test Voice',
      model: provider === 'external' ? 'tts-1' : '',
      speed: 1,
    },
  })
}

type SynthesizeResponder = (
  request: RecordedFetchRequest,
) => FetchRouteResult | Promise<FetchRouteResult>

function renderTts(
  ui: ReactNode,
  options: { provider?: TTSConfig['provider']; synthesize?: SynthesizeResponder } = {},
) {
  const provider = options.provider ?? 'builtin'
  const result = renderWithProviders(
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
          respond: () => ({ json: makeSettingsResponse({ preferences: ttsPreferences(provider) }) }),
        },
        {
          method: 'POST',
          path: '/api/tts/synthesize',
          respond: options.synthesize ?? (() => new Promise<FetchRouteResult>(() => {})),
        },
      ],
    },
  )
  return result
}

async function waitForTtsReady(queryClient: ReturnType<typeof renderWithProviders>['queryClient']): Promise<void> {
  await waitFor(() => expect(queryClient.getQueryData(['settings', 'default'])).toBeDefined())
  await waitFor(() => expect(ttsRef.current?.isEnabled).toBe(true))
}

async function startSpeaking(messageId: string, text: string): Promise<void> {
  await act(async () => {
    const current = ttsRef.current
    if (!current) throw new Error('expected the TTS provider to be mounted')
    void current.speakMessage(messageId, text)
  })
  await waitFor(() => expect(ttsRef.current?.isPlaying).toBe(true))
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

describe('TextToSpeechMiniBar', () => {
  it('stays hidden while nothing is being read', async () => {
    const { queryClient } = renderTts(<TextToSpeechMiniBar />)
    await waitForTtsReady(queryClient)

    expect(screen.queryByTestId('tts-mini-bar')).not.toBeInTheDocument()
  })

  it('shows progress, skips sentences, toggles pause and stops', async () => {
    const { queryClient } = renderTts(<TextToSpeechMiniBar />)
    await waitForTtsReady(queryClient)
    await startSpeaking('msg-1', 'First sentence. Second sentence. Third sentence.')

    const bar = await screen.findByTestId('tts-mini-bar')
    expect(bar).toHaveAttribute('data-tts-chrome', 'true')
    expect(bar).toHaveClass('w-full', 'md:rounded-t-lg')
    expect(within(bar).getByText('First sentence.')).toBeInTheDocument()
    expect(within(bar).getAllByText('1/3').length).toBeGreaterThan(0)
    expect(within(bar).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '33')

    const previousButtons = within(bar).getAllByRole('button', { name: 'Previous sentence' })
    const nextButtons = within(bar).getAllByRole('button', { name: 'Next sentence' })
    expect(previousButtons.every((button) => button instanceof HTMLButtonElement && button.disabled)).toBe(true)
    expect(nextButtons.every((button) => button instanceof HTMLButtonElement && !button.disabled)).toBe(true)

    fireEvent.click(nextButtons[0]!)
    await waitFor(() => expect(ttsRef.current?.sentenceIndex).toBe(1))
    await waitFor(() => expect(within(bar).getByText('Second sentence.')).toBeInTheDocument())
    expect(within(bar).getAllByText('2/3').length).toBeGreaterThan(0)
    expect(within(bar).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '67')
    expect(
      within(bar)
        .getAllByRole('button', { name: 'Previous sentence' })
        .every((button) => button instanceof HTMLButtonElement && !button.disabled),
    ).toBe(true)

    fireEvent.click(within(bar).getAllByRole('button', { name: 'Next sentence' })[0]!)
    await waitFor(() => expect(ttsRef.current?.sentenceIndex).toBe(2))
    await waitFor(() => expect(within(bar).getByText('Third sentence.')).toBeInTheDocument())
    expect(within(bar).getAllByText('3/3').length).toBeGreaterThan(0)
    expect(within(bar).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
    expect(
      within(bar)
        .getAllByRole('button', { name: 'Next sentence' })
        .every((button) => button instanceof HTMLButtonElement && button.disabled),
    ).toBe(true)

    fireEvent.click(within(bar).getAllByRole('button', { name: 'Previous sentence' })[0]!)
    await waitFor(() => expect(ttsRef.current?.sentenceIndex).toBe(1))
    await waitFor(() => expect(within(bar).getByText('Second sentence.')).toBeInTheDocument())

    fireEvent.click(within(bar).getAllByRole('button', { name: 'Pause reading' })[0]!)
    expect(ttsRef.current?.isPaused).toBe(true)
    expect(within(bar).getAllByRole('button', { name: 'Resume reading' }).length).toBeGreaterThan(0)

    fireEvent.click(within(bar).getAllByRole('button', { name: 'Resume reading' })[0]!)
    expect(ttsRef.current?.isPaused).toBe(false)
    expect(within(bar).getAllByRole('button', { name: 'Pause reading' }).length).toBeGreaterThan(0)

    fireEvent.click(within(bar).getAllByRole('button', { name: 'Stop reading' })[0]!)
    await waitFor(() => expect(ttsRef.current?.isIdle).toBe(true))
    expect(screen.queryByTestId('tts-mini-bar')).not.toBeInTheDocument()
  })

  it('skips sentences with arrow keys outside text inputs and ignores them inside inputs and textareas', async () => {
    const { queryClient } = renderTts(
      <>
        <TextToSpeechMiniBar />
        <input aria-label="search" />
        <textarea aria-label="notes" />
      </>,
    )
    await waitForTtsReady(queryClient)
    await startSpeaking('msg-1', 'Alpha one. Alpha two. Alpha three.')
    await screen.findByTestId('tts-mini-bar')

    fireEvent.keyDown(document, { key: 'ArrowRight' })
    await waitFor(() => expect(ttsRef.current?.sentenceIndex).toBe(1))

    fireEvent.keyDown(document, { key: 'ArrowLeft' })
    await waitFor(() => expect(ttsRef.current?.sentenceIndex).toBe(0))

    const input = screen.getByLabelText('search')
    input.focus()
    fireEvent.keyDown(input, { key: 'ArrowRight' })
    await act(async () => {
      await Promise.resolve()
    })
    expect(ttsRef.current?.sentenceIndex).toBe(0)

    const textarea = screen.getByLabelText('notes')
    textarea.focus()
    fireEvent.keyDown(textarea, { key: 'ArrowRight' })
    await act(async () => {
      await Promise.resolve()
    })
    expect(ttsRef.current?.sentenceIndex).toBe(0)

    fireEvent.keyDown(document, { key: 'ArrowRight', ctrlKey: true })
    await act(async () => {
      await Promise.resolve()
    })
    expect(ttsRef.current?.sentenceIndex).toBe(0)
  })

  it('retries the failed sentence from the error state', async () => {
    installAudio()
    installObjectUrl()
    const requestedTexts: string[] = []
    const { queryClient } = renderTts(<TextToSpeechMiniBar />, {
      provider: 'external',
      synthesize: (request) => {
        const body = z.object({ text: z.string() }).safeParse(request.body)
        requestedTexts.push(body.success ? body.data.text : '')
        if (requestedTexts.filter((item) => item === 'First retry.').length === 1) {
          return { status: 500, json: { error: 'synthesis failed' } }
        }
        return {
          headers: { 'Content-Type': 'audio/mpeg' },
          blob: new Blob(['audio'], { type: 'audio/mpeg' }),
        }
      },
    })
    await waitForTtsReady(queryClient)

    await act(async () => {
      const current = ttsRef.current
      if (!current) throw new Error('expected the TTS provider to be mounted')
      await current.speakMessage('msg-1', 'First retry. Second retry.')
    })

    await waitFor(() => expect(ttsRef.current?.state).toBe('error'))
    const bar = await screen.findByTestId('tts-mini-bar')
    expect(within(bar).getAllByText('Retry').length).toBeGreaterThan(0)
    expect(within(bar).getByText('synthesis failed')).toBeInTheDocument()
    expect(within(bar).getAllByRole('button', { name: 'Retry reading' }).length).toBeGreaterThan(0)

    fireEvent.click(within(bar).getAllByRole('button', { name: 'Retry reading' })[0]!)
    await waitFor(() => expect(ttsRef.current?.isPlaying).toBe(true))
    expect(requestedTexts.filter((text) => text === 'First retry.')).toHaveLength(2)
    expect(ttsRef.current?.error).toBeNull()
    expect(ttsRef.current?.currentText).toBe('First retry.')
  })

  it('uses the fixed overlay layout in overlay variant', async () => {
    const { queryClient } = renderTts(<TextToSpeechMiniBar variant="overlay" />)
    await waitForTtsReady(queryClient)
    await startSpeaking('msg-1', reply)

    const bar = await screen.findByTestId('tts-mini-bar')
    expect(bar).toHaveClass('fixed', 'inset-x-0', 'bottom-0', 'z-[80]', 'pb-safe')
  })
})

describe('GlobalSpeechPlayerBar', () => {
  it('renders only when outside a session or when a modal surface is open', async () => {
    const { queryClient } = renderTts(<GlobalSpeechPlayerBar />)
    await waitForTtsReady(queryClient)
    await startSpeaking('msg-1', reply)

    expect(await screen.findByTestId('tts-mini-bar')).toHaveClass('fixed', 'z-[80]')

    act(() => {
      useSpeechSurfaceStore.getState().enterSession()
    })
    expect(screen.queryByTestId('tts-mini-bar')).not.toBeInTheDocument()

    act(() => {
      useSpeechSurfaceStore.getState().registerSurface({
        id: 'modal-1',
        getElement: () => null,
        mode: 'overlay',
        priority: 10,
        modal: true,
      })
    })
    expect(await screen.findByTestId('tts-mini-bar')).toHaveClass('fixed', 'z-[80]')
  })
})
