import { describe, expect, it } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import { renderHookWithProviders } from '@/test/render'
import { createSettingsServer } from '@/test/fixtures/settingsServer'
import { useSettings } from '@/hooks/useSettings'
import type { UserPreferences } from '@/api/types/settings'
import { useTranscriptVerbosityCycle } from './useTranscriptVerbosityCycle'

function useCycleWithPreferences() {
  const cycle = useTranscriptVerbosityCycle()
  const { preferences } = useSettings()
  return { cycle, preferences }
}

async function renderCycle(
  initial: Partial<UserPreferences> = {},
  options: Parameters<typeof createSettingsServer>[1] = {},
) {
  const settings = createSettingsServer(initial, options)
  const result = renderHookWithProviders(() => useCycleWithPreferences(), {
    auth: false,
    theme: false,
    tts: false,
    fetchRoutes: settings.routes,
  })
  await waitFor(() => expect(result.result.current.preferences).toBeDefined())
  return result
}

async function expectPatch(result: Awaited<ReturnType<typeof renderCycle>>, expected: string) {
  await waitFor(() => {
    expect(result.fetchFake.lastRequest('PATCH', '/api/settings')?.body).toEqual({
      preferences: { transcriptVerbosity: expected },
    })
  })
}

describe('useTranscriptVerbosityCycle', () => {
  it('cycles from medium to high with a toast naming the level', async () => {
    const result = await renderCycle({ transcriptVerbosity: 'medium' })

    act(() => {
      result.result.current.cycle()
    })

    await expectPatch(result, 'high')
    expect(await screen.findByText('Transcript verbosity: High')).toBeInTheDocument()
  })

  it('cycles from high to low with a toast naming the level', async () => {
    const result = await renderCycle({ transcriptVerbosity: 'high' })

    act(() => {
      result.result.current.cycle()
    })

    await expectPatch(result, 'low')
    expect(await screen.findByText('Transcript verbosity: Low')).toBeInTheDocument()
  })

  it('treats an unset preference as medium and cycles to high', async () => {
    const result = await renderCycle({ transcriptVerbosity: undefined })

    act(() => {
      result.result.current.cycle()
    })

    await expectPatch(result, 'high')
    expect(await screen.findByText('Transcript verbosity: High')).toBeInTheDocument()
  })

  it('shows an error toast and no success toast when the update fails', async () => {
    const result = await renderCycle(
      { transcriptVerbosity: 'medium' },
      { patch: () => ({ status: 500, json: { error: 'write failed' } }) },
    )

    act(() => {
      result.result.current.cycle()
    })

    await expectPatch(result, 'high')
    expect(await screen.findByText('Failed to update transcript verbosity')).toBeInTheDocument()
    expect(screen.queryByText('Transcript verbosity: High')).not.toBeInTheDocument()
  })
})
