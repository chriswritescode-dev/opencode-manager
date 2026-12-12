import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { VoiceConversationController } from '@/hooks/useVoiceConversation'
import { installPointerCapture, installResizeObserver, installWindowSize } from '@/test/browserFakes'
import { createVoiceConversationControllerMock } from '@/test/test-utils'
import { FloatingVoiceOrb } from './FloatingVoiceOrb'

const FALLBACK_PILL_WIDTH = 260
const FALLBACK_PILL_HEIGHT = 48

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

function setPillSize(pill: HTMLElement, width: number, height = FALLBACK_PILL_HEIGHT): void {
  pill.getBoundingClientRect = () => ({
    x: 0,
    y: 0,
    width,
    height,
    top: 0,
    right: width,
    bottom: height,
    left: 0,
    toJSON: () => ({ x: 0, y: 0, width, height, top: 0, right: width, bottom: height, left: 0 }),
  })
}

describe('FloatingVoiceOrb', () => {
  it('renders one compact pill with the live transcript and inline controls', () => {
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

    const pill = screen.getByTestId('floating-voice-orb')
    expect(screen.getByRole('group', { name: 'Voice conversation' })).toBe(pill)
    expect(screen.queryByTestId('floating-voice-card')).toBeNull()

    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('add a retry to the upload call')
    expect(screen.getByText('add a retry to the upload call')).toHaveAttribute(
      'title',
      'Tap the orb to add a message',
    )

    expect(screen.getByRole('button', { name: 'Add a message' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop the agent' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit in text box' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Read replies aloud' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pause voice conversation' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'End voice conversation' })).toBeInTheDocument()
  })

  it('falls back to the label when there is no live transcript or notice', () => {
    renderOrb(buildController())

    expect(screen.getByRole('status')).toHaveTextContent('Listening')
  })

  it('sends the turn when the phase button is tapped', async () => {
    const user = userEvent.setup()
    const controller = buildController()
    renderOrb(controller)

    await user.click(screen.getByRole('button', { name: 'Send now' }))

    expect(controller.tapOrb).toHaveBeenCalledTimes(1)
  })

  it('ends the conversation from the pill', async () => {
    const user = userEvent.setup()
    const controller = buildController()
    renderOrb(controller)

    await user.click(screen.getByRole('button', { name: 'End voice conversation' }))

    expect(controller.exit).toHaveBeenCalledTimes(1)
  })

  it('pauses the conversation from the pill', async () => {
    const user = userEvent.setup()
    const controller = buildController()
    renderOrb(controller)

    await user.click(screen.getByRole('button', { name: 'Pause voice conversation' }))

    expect(controller.pause).toHaveBeenCalledTimes(1)
  })

  it('resumes a paused conversation from the pill', async () => {
    const user = userEvent.setup()
    const controller = buildController({ phase: 'paused', orbLabel: 'Resume voice conversation' })
    renderOrb(controller)

    const pill = screen.getByRole('button', { name: 'Resume voice conversation' })
    expect(pill).toHaveClass('opacity-50')
    await user.click(screen.getByRole('button', { name: 'Resume' }))

    expect(controller.resume).toHaveBeenCalledTimes(1)
    expect(controller.pause).not.toHaveBeenCalled()
  })

  it('continues a held reading from the pill', async () => {
    const user = userEvent.setup()
    const controller = buildController({ phase: 'paused', hasHeldReading: true })
    renderOrb(controller)

    await user.click(screen.getByRole('button', { name: 'Continue reading' }))

    expect(controller.resume).toHaveBeenCalledTimes(1)
  })

  it('stops the agent, edits in the text box, and toggles reading aloud', async () => {
    const user = userEvent.setup()
    const controller = buildController({
      canStopAgent: true,
      canEditInTextBox: true,
      canReadRepliesAloud: true,
      readRepliesAloud: false,
    })
    renderOrb(controller)

    await user.click(screen.getByRole('button', { name: 'Stop the agent' }))
    await user.click(screen.getByRole('button', { name: 'Edit in text box' }))
    await user.click(screen.getByRole('button', { name: 'Read replies aloud' }))

    expect(controller.stopAgent).toHaveBeenCalledTimes(1)
    expect(controller.editInTextBox).toHaveBeenCalledTimes(1)
    expect(controller.toggleReadRepliesAloud).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Read replies aloud' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('drags the pill and clamps it inside the viewport', () => {
    renderOrb(buildController())
    const pill = screen.getByTestId('floating-voice-orb')

    fireEvent.pointerDown(pill, { clientX: 300, clientY: 700, pointerId: 1 })
    fireEvent.pointerMove(pill, { clientX: 3000, clientY: 3000, pointerId: 1 })
    fireEvent.pointerUp(pill, { clientX: 3000, clientY: 3000, pointerId: 1 })

    expect(parseFloat(pill.style.left) + FALLBACK_PILL_WIDTH).toBeLessThanOrEqual(390)
    expect(parseFloat(pill.style.top) + FALLBACK_PILL_HEIGHT).toBeLessThanOrEqual(844)

    fireEvent.pointerDown(pill, { clientX: 100, clientY: 100, pointerId: 2 })
    fireEvent.pointerMove(pill, { clientX: -3000, clientY: -3000, pointerId: 2 })
    fireEvent.pointerUp(pill, { clientX: -3000, clientY: -3000, pointerId: 2 })

    expect(parseFloat(pill.style.left)).toBeGreaterThanOrEqual(8)
    expect(parseFloat(pill.style.top)).toBeGreaterThanOrEqual(8)
  })

  it('suppresses the phase tap when the gesture was a drag', () => {
    const controller = buildController()
    renderOrb(controller)

    const pill = screen.getByTestId('floating-voice-orb')
    fireEvent.pointerDown(pill, { clientX: 200, clientY: 500, pointerId: 1 })
    fireEvent.pointerMove(pill, { clientX: 240, clientY: 460, pointerId: 1 })
    fireEvent.pointerUp(pill, { clientX: 240, clientY: 460, pointerId: 1 })
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }))

    expect(controller.tapOrb).not.toHaveBeenCalled()
  })

  it('hides under an overlay and restores the dragged position', () => {
    const controller = buildController()
    const { rerender } = renderOrb(controller)

    const pill = screen.getByTestId('floating-voice-orb')
    fireEvent.pointerDown(pill, { clientX: 300, clientY: 640, pointerId: 1 })
    fireEvent.pointerMove(pill, { clientX: 260, clientY: 560, pointerId: 1 })
    fireEvent.pointerUp(pill, { clientX: 260, clientY: 560, pointerId: 1 })

    const left = pill.style.left
    const top = pill.style.top
    expect(left).not.toBe('')

    rerender(<FloatingVoiceOrb controller={controller} overlayActive />)
    expect(screen.queryByTestId('floating-voice-orb')).toBeNull()

    rerender(<FloatingVoiceOrb controller={controller} />)
    const restored = screen.getByTestId('floating-voice-orb')
    expect(restored.style.left).toBe(left)
    expect(restored.style.top).toBe(top)
  })

  it('re-clamps a dragged pill when it grows wider', () => {
    renderOrb(buildController())
    const resizeObserver = installResizeObserver()
    const pill = screen.getByTestId('floating-voice-orb')
    setPillSize(pill, 180)

    fireEvent.pointerDown(pill, { clientX: 300, clientY: 640, pointerId: 1 })
    fireEvent.pointerMove(pill, { clientX: 3000, clientY: 640, pointerId: 1 })
    fireEvent.pointerUp(pill, { clientX: 3000, clientY: 640, pointerId: 1 })

    expect(parseFloat(pill.style.left)).toBe(202)

    setPillSize(pill, 300)
    resizeObserver.reportHeight(FALLBACK_PILL_HEIGHT)

    expect(parseFloat(pill.style.left)).toBe(82)
    expect(parseFloat(pill.style.left) + 300).toBeLessThanOrEqual(390 - 8)
  })

  it('re-clamps a dragged pill when the viewport shrinks', () => {
    renderOrb(buildController())
    const pill = screen.getByTestId('floating-voice-orb')
    setPillSize(pill, 180)

    fireEvent.pointerDown(pill, { clientX: 300, clientY: 640, pointerId: 1 })
    fireEvent.pointerMove(pill, { clientX: 3000, clientY: 640, pointerId: 1 })
    fireEvent.pointerUp(pill, { clientX: 3000, clientY: 640, pointerId: 1 })

    expect(parseFloat(pill.style.left)).toBe(202)

    installWindowSize(320, 844)
    fireEvent(window, new Event('resize'))

    expect(parseFloat(pill.style.left)).toBe(132)
    expect(parseFloat(pill.style.left) + 180).toBeLessThanOrEqual(320 - 8)
  })
})
