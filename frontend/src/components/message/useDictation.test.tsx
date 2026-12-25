import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_STT_CONFIG } from '@/api/types/settings'
import { useSTT } from '@/hooks/useSTT'
import { getWebSpeechRecognizer } from '@/lib/webSpeechRecognizer'
import { installSpeechRecognition } from '@/test/browserFakes'
import { makeSettingsResponse, makeUserPreferences } from '@/test/fixtures/api'
import { createTestQueryClient, renderHookWithProviders } from '@/test/render'
import { useDictation } from './useDictation'

const recognition = installSpeechRecognition()
const RecognitionClass = window.SpeechRecognition

const settings = makeSettingsResponse({
  preferences: makeUserPreferences({ stt: { ...DEFAULT_STT_CONFIG, enabled: true, provider: 'builtin' } }),
})

function renderVoiceHook<T>(hook: () => T) {
  const queryClient = createTestQueryClient()
  queryClient.setQueryData(['settings', 'default'], settings)
  return renderHookWithProviders(hook, {
    auth: false,
    theme: false,
    tts: false,
    toaster: false,
    queryClient,
    fetchRoutes: [{ method: 'GET', path: '/api/settings', respond: () => ({ json: settings }) }],
  })
}

beforeEach(() => {
  getWebSpeechRecognizer().abort()
  vi.stubGlobal('SpeechRecognition', RecognitionClass)
  vi.stubGlobal('webkitSpeechRecognition', RecognitionClass)
})

describe('useDictation', () => {
  it('stops the microphone when the control that started it unmounts', async () => {
    const page = renderVoiceHook(() => useSTT())
    const control = renderVoiceHook(() => useDictation())

    await act(async () => {
      await control.result.current.start()
    })
    expect(page.result.current.isRecording).toBe(true)

    const instance = recognition.instances[0]
    instance.abort.mockClear()
    control.unmount()
    expect(instance.abort).toHaveBeenCalledTimes(1)
    act(() => instance.onend?.(new Event('end')))

    expect(page.result.current.isRecording).toBe(false)

    await act(async () => {
      await page.result.current.startRecording()
    })
    expect(page.result.current.isRecording).toBe(true)
  })

  it('leaves a recording started elsewhere running when it unmounts', async () => {
    const page = renderVoiceHook(() => useSTT())
    const control = renderVoiceHook(() => useDictation())

    await act(async () => {
      await page.result.current.startRecording()
    })
    expect(page.result.current.isRecording).toBe(true)
    const instance = recognition.instances[0]
    instance.abort.mockClear()
    control.unmount()

    expect(instance.abort).not.toHaveBeenCalled()
    expect(page.result.current.isRecording).toBe(true)
  })
})
