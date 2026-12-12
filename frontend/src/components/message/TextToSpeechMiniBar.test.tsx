import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { TTSConfig } from '@opencode-manager/shared'
import type { UserPreferences } from '@/api/types/settings'
import { installSpeechSynthesis } from '@/test/browserFakes'
import type { FetchRouteResult } from '@/test/fetchFake'
import { makeSettingsResponse, makeUserPreferences } from '@/test/fixtures/api'
import { renderWithProviders } from '@/test/render'
import { TTSProvider } from '@/contexts/TTSContext'
import { useTTS } from '@/hooks/useTTS'
import type { TTSContextValue } from '@/contexts/tts-context'
import { TTSButton } from '@/components/ui/tts-button'
import { TextToSpeechMiniBar } from './TextToSpeechMiniBar'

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

function renderTts(ui: ReactNode, options: { provider?: TTSConfig['provider'] } = {}) {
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
          respond: () => new Promise<FetchRouteResult>(() => {}),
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

function startSpeaking(messageId: string, text: string): Promise<void> {
  return act(async () => {
    const current = ttsRef.current
    if (!current) throw new Error('expected the TTS provider to be mounted')
    void current.speakMessage(messageId, text)
  })
}

beforeEach(() => {
  vi.stubGlobal('speechSynthesis', speech)
  vi.stubGlobal('SpeechSynthesisUtterance', UtteranceConstructor)
  ttsRef.current = null
  speech.spoken.length = 0
  speech.cancel.mockClear()
  speech.pause.mockClear()
  speech.resume.mockClear()
})

describe('TTSButton', () => {
  it('reads a message, pauses it and resumes it', async () => {
    const { queryClient } = renderTts(<TTSButton messageId="msg-1" content={reply} />)
    await waitForTtsReady(queryClient)

    fireEvent.click(screen.getByRole('button', { name: 'Read aloud' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Pause reading' }))

    expect(await screen.findByRole('button', { name: 'Resume reading' })).toBeInTheDocument()
    expect(ttsRef.current?.isPaused).toBe(true)
    expect(speech.pause).toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Resume reading' }))

    expect(await screen.findByRole('button', { name: 'Pause reading' })).toBeInTheDocument()
    expect(ttsRef.current?.isPaused).toBe(false)
    expect(speech.resume).toHaveBeenCalled()
  })

  it('stops a loading read from its own button', async () => {
    const { queryClient } = renderTts(<TTSButton messageId="msg-1" content={reply} />, { provider: 'external' })
    await waitForTtsReady(queryClient)

    fireEvent.click(screen.getByRole('button', { name: 'Read aloud' }))

    const stopButton = await screen.findByRole('button', { name: 'Stop reading' })
    expect(stopButton).not.toBeDisabled()
    fireEvent.click(stopButton)

    await waitFor(() => expect(ttsRef.current?.isIdle).toBe(true))
    expect(screen.getByRole('button', { name: 'Read aloud' })).toBeInTheDocument()
  })

  it('keeps other messages disabled while one message is loading', async () => {
    const { queryClient } = renderTts(
      <>
        <TTSButton messageId="msg-1" content={reply} />
        <TTSButton messageId="msg-2" content="Another reply." />
      </>,
      { provider: 'external' },
    )
    await waitForTtsReady(queryClient)

    fireEvent.click(screen.getAllByRole('button', { name: 'Read aloud' })[0])

    expect(await screen.findByRole('button', { name: 'Stop reading' })).not.toBeDisabled()
    expect(screen.getByRole('button', { name: 'Read aloud' })).toBeDisabled()
  })
})

describe('TextToSpeechMiniBar', () => {
  it('stays hidden while nothing is being read', async () => {
    const { queryClient } = renderTts(<TextToSpeechMiniBar />)
    await waitForTtsReady(queryClient)

    expect(screen.queryByTestId('tts-mini-bar')).not.toBeInTheDocument()
  })

  it('shows the read text with pause and stop, and stop returns to idle', async () => {
    const { queryClient } = renderTts(<TextToSpeechMiniBar />)
    await waitForTtsReady(queryClient)

    await startSpeaking('msg-1', reply)

    const bar = await screen.findByTestId('tts-mini-bar')
    expect(within(bar).getByText(reply)).toBeInTheDocument()

    fireEvent.click(within(bar).getByRole('button', { name: 'Pause reading' }))

    expect(ttsRef.current?.isPaused).toBe(true)
    expect(within(bar).getByRole('button', { name: 'Resume reading' })).toBeInTheDocument()

    fireEvent.click(within(bar).getByRole('button', { name: 'Stop reading' }))

    await waitFor(() => expect(ttsRef.current?.isIdle).toBe(true))
    expect(screen.queryByTestId('tts-mini-bar')).not.toBeInTheDocument()
  })
})
