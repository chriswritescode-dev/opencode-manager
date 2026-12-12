import { describe, expect, it, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { installWindowSize } from '@/test/browserFakes'
import { renderWithProviders } from '@/test/render'
import { DictationScopeBar } from './DictationScopeBar'

function renderBar() {
  installWindowSize(500)
  const onCancel = vi.fn()
  const onStop = vi.fn()
  const onSend = vi.fn()
  renderWithProviders(<DictationScopeBar onCancel={onCancel} onStop={onStop} onSend={onSend} />, {
    auth: false,
    theme: false,
    tts: false,
    toaster: false,
  })
  return { onCancel, onStop, onSend }
}

describe('DictationScopeBar', () => {
  it('offers cancel, insert and send controls while recording', () => {
    renderBar()

    expect(screen.getByRole('status', { name: 'Recording' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel dictation' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop dictation and insert text' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send dictation' })).toBeInTheDocument()
  })

  it('reports each action exactly once', () => {
    const { onCancel, onStop, onSend } = renderBar()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel dictation' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stop dictation and insert text' }))
    fireEvent.click(screen.getByRole('button', { name: 'Send dictation' }))

    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onStop).toHaveBeenCalledTimes(1)
    expect(onSend).toHaveBeenCalledTimes(1)
  })
})
