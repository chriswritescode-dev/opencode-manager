import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_STT_CONFIG } from '@/api/types/settings'
import { installSpeechRecognition } from '@/test/browserFakes'
import { appRoutes } from '@/test/fixtures/appRoutes'
import { makeRepo, makeSettingsResponse, makeUserPreferences } from '@/test/fixtures/api'
import { renderWithProviders } from '@/test/render'
import { LocationCatcher } from '@/test/test-components'
import type { FetchRoute } from '@/test/fetchFake'
import { useVoiceRequestStore } from '@/stores/voiceRequestStore'
import { MobileSessionDrawer } from './MobileSessionDrawer'

const repo = makeRepo({ id: 1, name: 'Alpha', fullPath: '/repos/a' })

function renderDrawer(route: string, sttEnabled = true) {
  installSpeechRecognition()
  const settings = makeSettingsResponse({
    preferences: makeUserPreferences({
      stt: { ...DEFAULT_STT_CONFIG, enabled: sttEnabled },
    }),
  })
  const capturedPathname = { current: '' }
  const capturedSearch = { current: '' }
  const onClose = vi.fn()
  const user = userEvent.setup()
  const fetchRoutes: FetchRoute[] = [
    { method: 'GET', path: '/api/settings', respond: () => ({ json: settings }) },
    ...appRoutes({ repos: [repo], servers: [], statuses: [], sessions: [] }),
  ]
  const result = renderWithProviders(
    <>
      <LocationCatcher capturedPathname={capturedPathname} capturedSearch={capturedSearch} />
      <MobileSessionDrawer isOpen progress={1} onClose={onClose} />
    </>,
    { route, events: true, theme: false, toaster: false, fetchRoutes },
  )
  return { ...result, user, capturedPathname, onClose }
}

describe('MobileSessionDrawer call', () => {
  it('requests voice mode and returns home from a non-session page', async () => {
    const { user, capturedPathname, onClose } = renderDrawer('/repos/1')

    await user.click(await screen.findByRole('button', { name: 'Call' }))

    expect(useVoiceRequestStore.getState().requested).toBe(true)
    expect(onClose).not.toHaveBeenCalled()
    await waitFor(() => expect(capturedPathname.current).toBe('/'))
  })

  it('stays on the open session when the call starts', async () => {
    const { user, capturedPathname, onClose } = renderDrawer('/repos/1/sessions/ses_1')

    await user.click(await screen.findByRole('button', { name: 'Call' }))

    expect(useVoiceRequestStore.getState().requested).toBe(true)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(capturedPathname.current).toBe('/repos/1/sessions/ses_1')
  })

  it('hides the call button when speech-to-text is disabled', async () => {
    renderDrawer('/repos/1', false)

    expect(await screen.findByRole('button', { name: 'Settings' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Call' })).toBeNull()
  })
})
