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
import { MobileSessionDrawer } from './MobileSessionDrawer'

const repo = makeRepo({ id: 1, name: 'Alpha', fullPath: '/repos/a' })

function renderDrawer(route: string) {
  installSpeechRecognition()
  const settings = makeSettingsResponse({
    preferences: makeUserPreferences({
      stt: { ...DEFAULT_STT_CONFIG, enabled: true },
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
  return { ...result, user, capturedPathname, capturedSearch, onClose }
}

describe('MobileSessionDrawer usage', () => {
  it('opens usage from the drawer footer without closing or navigating', async () => {
    const { user, capturedPathname, capturedSearch, onClose } = renderDrawer('/repos/1')

    const button = await screen.findByRole('button', { name: 'Usage' })
    expect(button).toHaveAttribute('title', 'Usage')

    await user.click(button)

    await waitFor(() => expect(new URLSearchParams(capturedSearch.current).get('usage')).toBe('open'))
    expect(capturedPathname.current).toBe('/repos/1')
    expect(onClose).not.toHaveBeenCalled()
  })
})
