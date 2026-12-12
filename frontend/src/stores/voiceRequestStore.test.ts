import { beforeEach, describe, expect, it } from 'vitest'
import { useVoiceRequestStore } from './voiceRequestStore'

describe('voiceRequestStore', () => {
  beforeEach(() => {
    useVoiceRequestStore.setState({ requested: false })
  })

  it('consumes every request exactly once', () => {
    expect(useVoiceRequestStore.getState().consume()).toBe(false)

    useVoiceRequestStore.getState().request()
    expect(useVoiceRequestStore.getState().requested).toBe(true)

    expect(useVoiceRequestStore.getState().consume()).toBe(true)
    expect(useVoiceRequestStore.getState().consume()).toBe(false)

    useVoiceRequestStore.getState().request()
    expect(useVoiceRequestStore.getState().consume()).toBe(true)
  })
})
