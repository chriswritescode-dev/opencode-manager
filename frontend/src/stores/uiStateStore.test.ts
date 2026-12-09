import { beforeEach, describe, expect, it } from 'vitest'
import { clearEditingMessageSession, useUIState } from './uiStateStore'

describe('useUIState editing message session', () => {
  beforeEach(() => {
    useUIState.setState({ editingMessageSessionId: null, isToolRailMounted: false })
  })

  it('records which session is editing a message', () => {
    useUIState.getState().setEditingMessageSessionId('session-a')

    expect(useUIState.getState().editingMessageSessionId).toBe('session-a')
  })

  it('keeps an edit by another session when a different session cleans up', () => {
    useUIState.getState().setEditingMessageSessionId('session-a')

    clearEditingMessageSession('session-b')

    expect(useUIState.getState().editingMessageSessionId).toBe('session-a')
  })

  it('clears the edit when the editing session cleans up', () => {
    useUIState.getState().setEditingMessageSessionId('session-a')

    clearEditingMessageSession('session-a')

    expect(useUIState.getState().editingMessageSessionId).toBeNull()
  })
})
