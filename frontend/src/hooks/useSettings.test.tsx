import { describe, expect, it, vi } from 'vitest'
import { act, screen, waitFor } from '@testing-library/react'
import { renderHookWithProviders, renderWithProviders, createTestQueryClient } from '@/test/render'
import { createSettingsServer } from '@/test/fixtures/settingsServer'
import { makeSettingsResponse, makeUserPreferences } from '@/test/fixtures/api'
import type { FetchRouteResult } from '@/test/fetchFake'
import type { SettingsResponse, UserPreferences } from '@/api/types/settings'
import { useSettingPreference, useSettings } from './useSettings'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolver) => {
    resolve = resolver
  })
  return { promise, resolve }
}

describe('useSettings', () => {
  it('applies transcript verbosity updates from the PATCH response without refetching or invalidating config caches', async () => {
    const settings = createSettingsServer(
      { transcriptVerbosity: 'medium' },
      {
        patch: () => ({
          json: makeSettingsResponse({
            preferences: makeUserPreferences({ transcriptVerbosity: 'low' }),
            updatedAt: 999,
          }),
        }),
      },
    )
    const result = renderHookWithProviders(() => useSettings(), {
      auth: false,
      theme: false,
      tts: false,
      fetchRoutes: settings.routes,
    })
    await waitFor(() => expect(result.result.current.preferences).toBeDefined())
    const invalidateSpy = vi.spyOn(result.queryClient, 'invalidateQueries')

    act(() => {
      result.result.current.updateSettings({ transcriptVerbosity: 'low' })
    })

    await waitFor(() => {
      expect(result.queryClient.getQueryData<SettingsResponse>(['settings', 'default'])?.updatedAt).toBe(999)
    })
    expect(result.queryClient.getQueryData<SettingsResponse>(['settings', 'default'])?.preferences.transcriptVerbosity).toBe('low')
    expect(result.fetchFake.findRequests('GET', '/api/settings')).toHaveLength(1)
    expect(invalidateSpy).not.toHaveBeenCalled()
    invalidateSpy.mockRestore()
  })

  it('does not flicker back to an earlier response when rapid updates resolve out of order', async () => {
    const first = deferred<FetchRouteResult>()
    const second = deferred<FetchRouteResult>()
    let patchCalls = 0
    const result = renderHookWithProviders(() => useSettings(), {
      auth: false,
      theme: false,
      tts: false,
      fetchRoutes: [
        {
          method: 'GET',
          path: '/api/settings',
          respond: () => ({
            json: makeSettingsResponse({
              preferences: makeUserPreferences({ transcriptVerbosity: 'medium' }),
              updatedAt: 1,
            }),
          }),
        },
        {
          method: 'PATCH',
          path: '/api/settings',
          respond: () => {
            patchCalls += 1
            return patchCalls === 1 ? first.promise : second.promise
          },
        },
      ],
    })
    await waitFor(() => expect(result.result.current.preferences).toBeDefined())

    act(() => {
      result.result.current.updateSettings({ transcriptVerbosity: 'high' })
    })
    await waitFor(() => expect(result.fetchFake.findRequests('PATCH', '/api/settings')).toHaveLength(1))
    expect(result.queryClient.getQueryData<SettingsResponse>(['settings', 'default'])?.preferences.transcriptVerbosity).toBe('high')

    act(() => {
      result.result.current.updateSettings({ transcriptVerbosity: 'low' })
    })
    await waitFor(() => expect(result.fetchFake.findRequests('PATCH', '/api/settings')).toHaveLength(2))
    expect(result.queryClient.getQueryData<SettingsResponse>(['settings', 'default'])?.preferences.transcriptVerbosity).toBe('low')

    await act(async () => {
      first.resolve({
        json: makeSettingsResponse({
          preferences: makeUserPreferences({ transcriptVerbosity: 'high' }),
          updatedAt: 10,
        }),
      })
    })
    await waitFor(() => {
      expect(result.queryClient.isMutating({ mutationKey: ['settings', 'default'] })).toBe(1)
    })
    expect(result.queryClient.getQueryData<SettingsResponse>(['settings', 'default'])?.preferences.transcriptVerbosity).toBe('low')

    await act(async () => {
      second.resolve({
        json: makeSettingsResponse({
          preferences: makeUserPreferences({ transcriptVerbosity: 'low' }),
          updatedAt: 20,
        }),
      })
    })
    await waitFor(() => {
      expect(result.queryClient.getQueryData<SettingsResponse>(['settings', 'default'])?.updatedAt).toBe(20)
    })
    expect(result.queryClient.getQueryData<SettingsResponse>(['settings', 'default'])?.preferences.transcriptVerbosity).toBe('low')
    expect(result.queryClient.isMutating({ mutationKey: ['settings', 'default'] })).toBe(0)
    expect(result.fetchFake.findRequests('GET', '/api/settings')).toHaveLength(1)
  })

  it('ignores a slower earlier response that finishes after a newer mutation', async () => {
    const first = deferred<FetchRouteResult>()
    const second = deferred<FetchRouteResult>()
    let patchCalls = 0
    const result = renderHookWithProviders(() => useSettings(), {
      auth: false,
      theme: false,
      tts: false,
      fetchRoutes: [
        {
          method: 'GET',
          path: '/api/settings',
          respond: () => ({
            json: makeSettingsResponse({
              preferences: makeUserPreferences({ transcriptVerbosity: 'medium' }),
              updatedAt: 1,
            }),
          }),
        },
        {
          method: 'PATCH',
          path: '/api/settings',
          respond: () => {
            patchCalls += 1
            return patchCalls === 1 ? first.promise : second.promise
          },
        },
      ],
    })
    await waitFor(() => expect(result.result.current.preferences).toBeDefined())

    act(() => {
      result.result.current.updateSettings({ transcriptVerbosity: 'high' })
      result.result.current.updateSettings({ transcriptVerbosity: 'low' })
    })
    await waitFor(() => expect(result.fetchFake.findRequests('PATCH', '/api/settings')).toHaveLength(2))

    await act(async () => {
      second.resolve({
        json: makeSettingsResponse({
          preferences: makeUserPreferences({ transcriptVerbosity: 'low' }),
          updatedAt: 20,
        }),
      })
    })
    await waitFor(() => {
      expect(result.queryClient.getQueryData<SettingsResponse>(['settings', 'default'])?.updatedAt).toBe(20)
    })

    await act(async () => {
      first.resolve({
        json: makeSettingsResponse({
          preferences: makeUserPreferences({ transcriptVerbosity: 'high' }),
          updatedAt: 10,
        }),
      })
    })
    await waitFor(() => {
      expect(result.queryClient.isMutating({ mutationKey: ['settings', 'default'] })).toBe(0)
    })
    expect(result.queryClient.getQueryData<SettingsResponse>(['settings', 'default'])?.preferences.transcriptVerbosity).toBe('low')
    expect(result.queryClient.getQueryData<SettingsResponse>(['settings', 'default'])?.updatedAt).toBe(20)
  })

  it('invalidates config caches for config-affecting updates', async () => {
    const settings = createSettingsServer({ serverEnvVars: [] })
    const result = renderHookWithProviders(() => useSettings(), {
      auth: false,
      theme: false,
      tts: false,
      fetchRoutes: settings.routes,
    })
    await waitFor(() => expect(result.result.current.preferences).toBeDefined())
    const invalidateSpy = vi.spyOn(result.queryClient, 'invalidateQueries')

    act(() => {
      result.result.current.updateSettings({ serverEnvVars: [{ key: 'FOO', value: 'bar' }] })
    })

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['opencode', 'config'] })
    })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['health'] })
    expect(invalidateSpy).not.toHaveBeenCalledWith({ queryKey: ['settings', 'default'] })
    expect(result.fetchFake.findRequests('GET', '/api/settings')).toHaveLength(1)
    expect(result.queryClient.getQueryData<SettingsResponse>(['settings', 'default'])?.preferences.serverEnvVars).toEqual([
      { key: 'FOO', value: 'bar' },
    ])
    invalidateSpy.mockRestore()
  })
})

describe('useSettingPreference', () => {
  it('does not re-render consumers when a different preference changes', async () => {
    let simpleChatModeRenders = 0
    let updateSettings: ReturnType<typeof useSettings>['updateSettings'] | undefined
    function Consumer() {
      const simpleChatMode = useSettingPreference('simpleChatMode', false)
      simpleChatModeRenders += 1
      return <span data-testid="simple-chat-mode">{String(simpleChatMode)}</span>
    }
    function Updater() {
      const settings = useSettings()
      updateSettings = settings.updateSettings
      return null
    }
    const settings = createSettingsServer({ transcriptVerbosity: 'medium', simpleChatMode: false })
    const queryClient = createTestQueryClient()
    const initialPreferences: Partial<UserPreferences> = { transcriptVerbosity: 'medium', simpleChatMode: false }
    queryClient.setQueryData(['settings', 'default'], makeSettingsResponse({ preferences: makeUserPreferences(initialPreferences) }))
    const result = renderWithProviders(
      <>
        <Consumer />
        <Updater />
      </>,
      {
        auth: false,
        theme: false,
        tts: false,
        queryClient,
        fetchRoutes: settings.routes,
      },
    )
    expect(screen.getByTestId('simple-chat-mode')).toHaveTextContent('false')
    const rendersBefore = simpleChatModeRenders

    act(() => {
      updateSettings?.({ transcriptVerbosity: 'low' })
    })
    await waitFor(() => {
      expect(result.queryClient.getQueryData<SettingsResponse>(['settings', 'default'])?.preferences.transcriptVerbosity).toBe('low')
    })
    expect(simpleChatModeRenders).toBe(rendersBefore)

    act(() => {
      updateSettings?.({ simpleChatMode: true })
    })
    await waitFor(() => {
      expect(screen.getByTestId('simple-chat-mode')).toHaveTextContent('true')
    })
    expect(simpleChatModeRenders).toBeGreaterThan(rendersBefore)
  })
})
