import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { VoiceConversationController } from '@/hooks/useVoiceConversation'
import { installPointerCapture, installWindowSize } from '@/test/browserFakes'
import { createVoiceConversationControllerMock } from '@/test/test-utils'
import { FloatingVoiceOrb } from './FloatingVoiceOrb'

const ORB_SIZE = 72

function buildController(
  overrides: Partial<VoiceConversationController> = {},
): VoiceConversationController {
  return createVoiceConversationControllerMock({
    isActive: true,
    phase: 'listening',
    label: 'Listening',
    hint: 'Speak what you want the agent to do',
    orbLabel: 'Send now',
    ...overrides,
  })
}

function renderOrb(controller: VoiceConversationController) {
  installPointerCapture()
  installWindowSize(390, 844)
  return render(<FloatingVoiceOrb controller={controller} />)
}

describe('FloatingVoiceOrb', () => {
  it('keeps the orb collapsed until it is tapped, then shows the caption and controls', async () => {
    const user = userEvent.setup()
    const controller = buildController({
      phase: 'working',
      label: 'Working',
      hint: 'Tap the orb to add a message',
      orbLabel: 'Add a message',
      liveTranscript: 'add a retry to the upload call',
      notice: 'Replies may include code and paths',
      canStopAgent: true,
      canEditInTextBox: true,
    })
    renderOrb(controller)

    expect(screen.getByTestId('floating-voice-orb')).toBeInTheDocument()
    expect(screen.queryByText('add a retry to the upload call')).toBeNull()
    expect(screen.queryByRole('button', { name: 'End voice conversation' })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Add a message' }))

    expect(screen.getByText('Working')).toBeInTheDocument()
    expect(screen.getByText('add a retry to the upload call')).toBeInTheDocument()
    expect(screen.getByText('Replies may include code and paths')).toBeInTheDocument()
    expect(screen.getByText('Tap the orb to add a message')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop the agent' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit in text box' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Read replies aloud' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pause voice conversation' })).toBeInTheDocument()
  })

  it('ends the conversation from the expanded card', async () => {
    const user = userEvent.setup()
    const controller = buildController()
    renderOrb(controller)

    await user.click(screen.getByRole('button', { name: 'Send now' }))
    await user.click(screen.getByRole('button', { name: 'End voice conversation' }))

    expect(controller.exit).toHaveBeenCalledTimes(1)
  })

  it('resumes a paused conversation from the expanded card', async () => {
    const user = userEvent.setup()
    const controller = buildController({ phase: 'paused', orbLabel: 'Resume voice conversation' })
    renderOrb(controller)

    await user.click(screen.getByRole('button', { name: 'Resume voice conversation' }))
    await user.click(screen.getByRole('button', { name: 'Resume' }))

    expect(controller.resume).toHaveBeenCalledTimes(1)
    expect(controller.pause).not.toHaveBeenCalled()
  })

  it('drags the orb and clamps it inside the viewport', () => {
    renderOrb(buildController())
    const orb = screen.getByTestId('floating-voice-orb')

    fireEvent.pointerDown(orb, { clientX: 300, clientY: 700, pointerId: 1 })
    fireEvent.pointerMove(orb, { clientX: 3000, clientY: 3000, pointerId: 1 })
    fireEvent.pointerUp(orb, { clientX: 3000, clientY: 3000, pointerId: 1 })

    expect(parseFloat(orb.style.left) + ORB_SIZE).toBeLessThanOrEqual(390)
    expect(parseFloat(orb.style.top) + ORB_SIZE).toBeLessThanOrEqual(844)

    fireEvent.pointerDown(orb, { clientX: 100, clientY: 100, pointerId: 2 })
    fireEvent.pointerMove(orb, { clientX: -3000, clientY: -3000, pointerId: 2 })
    fireEvent.pointerUp(orb, { clientX: -3000, clientY: -3000, pointerId: 2 })

    expect(parseFloat(orb.style.left)).toBeGreaterThanOrEqual(0)
    expect(parseFloat(orb.style.top)).toBeGreaterThanOrEqual(0)
  })

  it('does not open the card when the orb is dragged', () => {
    renderOrb(buildController())

    const orb = screen.getByTestId('floating-voice-orb')
    fireEvent.pointerDown(orb, { clientX: 200, clientY: 500, pointerId: 1 })
    fireEvent.pointerMove(orb, { clientX: 240, clientY: 460, pointerId: 1 })
    fireEvent.pointerUp(orb, { clientX: 240, clientY: 460, pointerId: 1 })
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }))

    expect(screen.queryByRole('button', { name: 'End voice conversation' })).toBeNull()
  })

  it('hides the orb and card under an overlay without losing the expanded state', () => {
    const controller = buildController()
    const { rerender } = renderOrb(controller)

    fireEvent.click(screen.getByRole('button', { name: 'Send now' }))
    expect(screen.getByTestId('floating-voice-card')).toBeInTheDocument()

    rerender(<FloatingVoiceOrb controller={controller} overlayActive />)
    expect(screen.queryByTestId('floating-voice-orb')).toBeNull()
    expect(screen.queryByTestId('floating-voice-card')).toBeNull()

    rerender(<FloatingVoiceOrb controller={controller} />)
    expect(screen.getByTestId('floating-voice-orb')).toBeInTheDocument()
    expect(screen.getByTestId('floating-voice-card')).toBeInTheDocument()
  })
})
