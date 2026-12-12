import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import type { SessionMessageInfo } from '@opencode-manager/shared/opencode'
import { useAutoScroll } from './useAutoScroll'
import { makeUserMessage } from '@/test/fixtures/api'
import { createTouchEvent, installResizeObserver } from '@/test/browserFakes'

function createScrollContainer() {
  const div = document.createElement('div')
  document.body.appendChild(div)

  let scrollTopValue = 0
  const clientHeight = 400
  let scrollHeightValue = 800

  Object.defineProperty(div, 'clientHeight', {
    configurable: true,
    get: () => clientHeight,
  })

  Object.defineProperty(div, 'scrollHeight', {
    configurable: true,
    get: () => scrollHeightValue,
  })

  Object.defineProperty(div, 'scrollTop', {
    configurable: true,
    get: () => scrollTopValue,
    set: (value: number) => {
      scrollTopValue = Math.max(0, Math.min(value, scrollHeightValue - clientHeight))
      div.dispatchEvent(new Event('scroll'))
    },
  })

  Object.defineProperty(div, 'scrollBy', {
    configurable: true,
    value: (options?: ScrollToOptions) => {
      div.scrollTop = scrollTopValue + (options?.top ?? 0)
    },
  })

  return {
    div,
    setScrollHeight: (value: number) => {
      scrollHeightValue = value
    },
    getScrollTop: () => scrollTopValue,
    setScrollTop: (value: number) => {
      scrollTopValue = value
    },
    cleanup: () => {
      document.body.removeChild(div)
    },
  }
}

describe('useAutoScroll', () => {
  let containerHarness: ReturnType<typeof createScrollContainer> | null = null

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 0))
  })

  afterEach(() => {
    if (containerHarness) {
      containerHarness.cleanup()
      containerHarness = null
    }
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.clearAllTimers()
  })

  const createMessage = (id: string, type: 'user' | 'assistant'): SessionMessageInfo => (
    type === 'user'
      ? makeUserMessage({ id, time: { created: Date.now() } })
      : {
        id,
        type: 'assistant',
        agent: 'build',
        model: { providerID: 'anthropic', id: 'claude-sonnet-4' },
        content: [],
        time: { created: Date.now() },
      }
  )

  const setupHook = (
    messages: SessionMessageInfo[],
    options: {
      sessionId?: string
      isContentReady?: boolean
      container?: HTMLDivElement | null
      layoutVersion?: string | number
    } = {}
  ) => {
    containerHarness = createScrollContainer()
    const onScrollStateChange = vi.fn()

    const initialProps = {
      container: options.container === undefined ? containerHarness.div : options.container,
      messages,
      sessionId: options.sessionId ?? 'session-1',
      contentVersion: messages.length,
      layoutVersion: options.layoutVersion,
      isContentReady: options.isContentReady ?? true,
      onScrollStateChange,
    }

    const renderResult = renderHook(
      (props: Parameters<typeof useAutoScroll>[0]) => useAutoScroll(props),
      { initialProps }
    )

    return { renderResult, containerHarness, onScrollStateChange }
  }

  it('scrolls to bottom on initial messages', () => {
    const messages = [createMessage('1', 'user'), createMessage('2', 'assistant')]
    const { containerHarness } = setupHook(messages)

    act(() => {
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(containerHarness.div.scrollHeight - containerHarness.div.clientHeight)
  })

  it('auto-follows when new assistant message arrives', () => {
    const messages = [createMessage('1', 'user')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      vi.advanceTimersByTime(100)
    })

    const initialScrollTop = containerHarness.getScrollTop()
    expect(initialScrollTop).toBe(containerHarness.div.scrollHeight - containerHarness.div.clientHeight)

    containerHarness.setScrollHeight(containerHarness.div.scrollHeight + 200)
    const newMessages = [...messages, createMessage('2', 'assistant')]

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages: newMessages,
        sessionId: 'session-1',
        contentVersion: newMessages.length,
        onScrollStateChange,
      })
    })

    act(() => {
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(containerHarness.div.scrollHeight - containerHarness.div.clientHeight)
  })

  it('stays engaged after scrollToBottom() through streaming reflow drift', () => {
    const messages = [createMessage('1', 'user'), createMessage('2', 'assistant')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      renderResult.result.current.scrollToBottom()
    })

    const bottomPosition = containerHarness.div.scrollHeight - containerHarness.div.clientHeight
    containerHarness.setScrollTop(bottomPosition - 2)

    act(() => {
      containerHarness.div.dispatchEvent(new Event('scroll'))
    })

    containerHarness.setScrollHeight(containerHarness.div.scrollHeight + 100)

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages,
        sessionId: 'session-1',
        contentVersion: messages.length + 1,
        onScrollStateChange,
      })
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(containerHarness.div.scrollHeight - containerHarness.div.clientHeight)
  })

  it('scrolls to bottom again after layout frames', () => {
    const messages = [createMessage('1', 'user'), createMessage('2', 'assistant')]
    const { renderResult, containerHarness } = setupHook(messages)

    act(() => {
      renderResult.result.current.scrollToBottom()
    })

    containerHarness.setScrollHeight(containerHarness.div.scrollHeight + 300)

    act(() => {
      vi.runOnlyPendingTimers()
    })

    expect(containerHarness.getScrollTop()).toBe(containerHarness.div.scrollHeight - containerHarness.div.clientHeight)
  })

  it('does not keep forcing bottom after user scrolls up', () => {
    const messages = [createMessage('1', 'user'), createMessage('2', 'assistant')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      renderResult.result.current.scrollToBottom()
    })

    const userPosition = 100
    act(() => {
      containerHarness.setScrollTop(userPosition)
      containerHarness.div.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: -50,
          bubbles: true,
        })
      )
      vi.runOnlyPendingTimers()
    })

    expect(onScrollStateChange).toHaveBeenCalledWith(true)
    expect(containerHarness.getScrollTop()).toBe(userPosition)
  })

  it('cancels pending bottom scroll as soon as user touches the list', () => {
    const messages = [createMessage('1', 'user'), createMessage('2', 'assistant')]
    const { renderResult, containerHarness } = setupHook(messages)

    act(() => {
      renderResult.result.current.scrollToBottom()
    })

    const userPosition = 120
    act(() => {
      containerHarness.div.dispatchEvent(
        new PointerEvent('pointerdown', {
          clientY: 200,
          bubbles: true,
        })
      )
      containerHarness.setScrollTop(userPosition)
      vi.runOnlyPendingTimers()
    })

    expect(containerHarness.getScrollTop()).toBe(userPosition)
  })

  it('cancels pending bottom scroll when user wheel-scrolls up before pending frames complete', () => {
    const messages = [createMessage('1', 'user'), createMessage('2', 'assistant')]
    const { renderResult, containerHarness } = setupHook(messages)

    act(() => {
      renderResult.result.current.scrollToBottom()
    })

    const userPosition = 150
    act(() => {
      containerHarness.div.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: -50,
          bubbles: true,
        })
      )
      containerHarness.setScrollTop(userPosition)
      vi.runOnlyPendingTimers()
    })

    expect(containerHarness.getScrollTop()).toBe(userPosition)
  })

  it('does not show scroll button on tiny upward drag from bottom', () => {
    const messages = [createMessage('1', 'user')]
    const { containerHarness, onScrollStateChange } = setupHook(messages)
    const bottomPosition = containerHarness.div.scrollHeight - containerHarness.div.clientHeight

    act(() => {
      containerHarness.setScrollTop(bottomPosition - 20)
      containerHarness.div.dispatchEvent(
        new PointerEvent('pointerdown', {
          clientY: 200,
          bubbles: true,
        })
      )
      containerHarness.div.dispatchEvent(
        new PointerEvent('pointermove', {
          clientY: 260,
          bubbles: true,
        })
      )
    })

    expect(onScrollStateChange).not.toHaveBeenCalledWith(true)
  })

  it('disengages when user fires a wheel-up event', () => {
    const messages = [createMessage('1', 'user')]
    const { containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      containerHarness.setScrollTop(100)
      containerHarness.div.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: -50,
          bubbles: true,
        })
      )
    })

    expect(onScrollStateChange).toHaveBeenCalledWith(true)

    const bottomPosition = containerHarness.div.scrollHeight - containerHarness.div.clientHeight
    containerHarness.setScrollHeight(bottomPosition + 200)

    const currentScrollTop = containerHarness.getScrollTop()
    expect(currentScrollTop).not.toBe(containerHarness.div.scrollHeight - containerHarness.div.clientHeight)
  })

  it('disengages when user drags upward (pointer down -> move up -> up)', () => {
    const messages = [createMessage('1', 'user')]
    const { containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      containerHarness.setScrollTop(100)
      containerHarness.div.dispatchEvent(
        new PointerEvent('pointerdown', {
          clientY: 200,
          bubbles: true,
        })
      )
      containerHarness.div.dispatchEvent(
        new PointerEvent('pointermove', {
          clientY: 260,
          bubbles: true,
        })
      )
    })

    expect(onScrollStateChange).toHaveBeenCalledWith(true)

    const bottomPosition = containerHarness.div.scrollHeight - containerHarness.div.clientHeight
    containerHarness.setScrollHeight(bottomPosition + 200)

    const currentScrollTop = containerHarness.getScrollTop()
    expect(currentScrollTop).not.toBe(containerHarness.div.scrollHeight - containerHarness.div.clientHeight)
  })

  it('disengages when mobile touch scrolls upward without pointer events', () => {
    const messages = [createMessage('1', 'user')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      containerHarness.setScrollTop(100)
      containerHarness.div.dispatchEvent(createTouchEvent('touchstart', [{ clientX: 0, clientY: 200 }]))
      containerHarness.div.dispatchEvent(createTouchEvent('touchmove', [{ clientX: 0, clientY: 260 }]))
    })

    expect(onScrollStateChange).toHaveBeenCalledWith(true)

    containerHarness.setScrollHeight(containerHarness.div.scrollHeight + 200)

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages,
        sessionId: 'session-1',
        contentVersion: messages.length + 1,
        onScrollStateChange,
      })
      vi.runOnlyPendingTimers()
    })

    expect(containerHarness.getScrollTop()).toBe(100)
  })

  it('does not scroll to bottom on content update after a half-page scroll up', () => {
    const messages = [createMessage('1', 'user'), createMessage('2', 'assistant')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      vi.advanceTimersByTime(100)
    })

    const bottomPosition = containerHarness.div.scrollHeight - containerHarness.div.clientHeight
    expect(containerHarness.getScrollTop()).toBe(bottomPosition)

    act(() => {
      renderResult.result.current.scrollByUser(-containerHarness.div.clientHeight / 2)
    })

    const halfPagePosition = containerHarness.getScrollTop()
    expect(halfPagePosition).toBe(bottomPosition - containerHarness.div.clientHeight / 2)
    expect(onScrollStateChange).toHaveBeenCalledWith(true)

    act(() => {
      vi.advanceTimersByTime(400)
    })

    containerHarness.setScrollHeight(containerHarness.div.scrollHeight + 200)

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages,
        sessionId: 'session-1',
        contentVersion: messages.length + 1,
        onScrollStateChange,
      })
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(halfPagePosition)
  })

  it('shows scroll button when streaming growth carries disengaged user past threshold', () => {
    const messages = [createMessage('1', 'user')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages)
    const nearBottomPosition = containerHarness.div.scrollHeight - containerHarness.div.clientHeight - 60

    act(() => {
      containerHarness.setScrollTop(nearBottomPosition)
      containerHarness.div.dispatchEvent(createTouchEvent('touchstart', [{ clientX: 0, clientY: 200 }]))
      containerHarness.div.dispatchEvent(createTouchEvent('touchmove', [{ clientX: 0, clientY: 260 }]))
    })

    expect(onScrollStateChange).not.toHaveBeenCalledWith(true)

    containerHarness.setScrollHeight(containerHarness.div.scrollHeight + 200)

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages,
        sessionId: 'session-1',
        contentVersion: messages.length + 1,
        onScrollStateChange,
      })
    })

    expect(onScrollStateChange).toHaveBeenCalledWith(true)
    expect(containerHarness.getScrollTop()).toBe(nearBottomPosition)
  })

  it('re-engages when user scrolls back to within threshold', () => {
    const messages = [createMessage('1', 'user')]
    const { containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      containerHarness.setScrollTop(100)
      containerHarness.div.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: -50,
          bubbles: true,
        })
      )
    })

    expect(onScrollStateChange).toHaveBeenCalledWith(true)

    const scrollHeight = containerHarness.div.scrollHeight
    const clientHeight = containerHarness.div.clientHeight
    const withinThresholdPosition = scrollHeight - clientHeight - 30

    onScrollStateChange.mockClear()

    act(() => {
      containerHarness.div.scrollTop = withinThresholdPosition
    })

    expect(onScrollStateChange).toHaveBeenCalledWith(false)
  })

  it('always scrolls to bottom when user sends a message', () => {
    const messages = [createMessage('1', 'assistant')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      containerHarness.setScrollTop(100)
      containerHarness.div.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: -50,
          bubbles: true,
        })
      )
    })

    expect(onScrollStateChange).toHaveBeenCalledWith(true)

    const newMessages = [...messages, createMessage('2', 'user')]

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages: newMessages,
        sessionId: 'session-1',
        contentVersion: newMessages.length,
        onScrollStateChange,
      })
    })

    act(() => {
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(containerHarness.div.scrollHeight - containerHarness.div.clientHeight)
  })

  it('does not force bottom when older history is prepended and the tail user message is unchanged', () => {
    const messages = [createMessage('1', 'assistant'), createMessage('2', 'user')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      vi.advanceTimersByTime(100)
    })

    const userPosition = 100
    act(() => {
      containerHarness.setScrollTop(userPosition)
      containerHarness.div.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: -50,
          bubbles: true,
        })
      )
    })

    expect(onScrollStateChange).toHaveBeenCalledWith(true)

    containerHarness.setScrollHeight(containerHarness.div.scrollHeight + 200)

    const olderPage = [createMessage('0', 'user'), ...messages]

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages: olderPage,
        sessionId: 'session-1',
        contentVersion: olderPage.length,
        onScrollStateChange,
      })
    })

    act(() => {
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(userPosition)
  })

  it('still forces bottom when a genuinely new user message is appended', () => {
    const messages = [createMessage('1', 'assistant')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      vi.advanceTimersByTime(100)
    })

    act(() => {
      containerHarness.setScrollTop(100)
      containerHarness.div.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: -50,
          bubbles: true,
        })
      )
    })

    expect(onScrollStateChange).toHaveBeenCalledWith(true)

    const appended = [...messages, createMessage('2', 'user')]

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages: appended,
        sessionId: 'session-1',
        contentVersion: appended.length,
        onScrollStateChange,
      })
    })

    act(() => {
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(containerHarness.div.scrollHeight - containerHarness.div.clientHeight)
  })

  it('resets state when sessionId changes', () => {
    const messages = [createMessage('1', 'user')]
    const { renderResult, containerHarness } = setupHook(messages, { sessionId: 'session-1' })

    act(() => {
      containerHarness.div.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: -50,
          bubbles: true,
        })
      )
    })

    const newMessages = [createMessage('2', 'user')]

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages: newMessages,
        sessionId: 'session-2',
        contentVersion: newMessages.length,
        onScrollStateChange: vi.fn(),
      })
    })

    act(() => {
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(containerHarness.div.scrollHeight - containerHarness.div.clientHeight)
  })

  it('scrolls to bottom and tracks user scroll once the container mounts after messages arrive', () => {
    const messages = [createMessage('1', 'user'), createMessage('2', 'assistant')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages, { container: null })

    act(() => {
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(0)

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages,
        sessionId: 'session-1',
        contentVersion: messages.length,
        onScrollStateChange,
      })
    })

    act(() => {
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(containerHarness.div.scrollHeight - containerHarness.div.clientHeight)

    act(() => {
      containerHarness.setScrollTop(100)
      containerHarness.div.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: -50,
          bubbles: true,
        })
      )
    })

    expect(onScrollStateChange).toHaveBeenCalledWith(true)
  })

  it('waits for ready content before the initial scroll', () => {
    const messages = [createMessage('1', 'user'), createMessage('2', 'assistant')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages, { isContentReady: false })

    act(() => {
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(0)

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages,
        sessionId: 'session-1',
        contentVersion: messages.length,
        onScrollStateChange,
      })
    })

    act(() => {
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(containerHarness.div.scrollHeight - containerHarness.div.clientHeight)
  })

  it('disengages and shows the scroll button on a native scrollbar drag upward', () => {
    const messages = [createMessage('1', 'user')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(containerHarness.getScrollTop()).toBe(400)

    act(() => {
      containerHarness.div.scrollTop = 100
    })

    expect(onScrollStateChange).toHaveBeenCalledWith(true)

    containerHarness.setScrollHeight(1000)

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages,
        sessionId: 'session-1',
        contentVersion: messages.length + 1,
        onScrollStateChange,
      })
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(100)
  })

  it('keeps disengagement while scrolling upward slowly within the bottom threshold during streaming', () => {
    const messages = [createMessage('1', 'user')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      vi.advanceTimersByTime(100)
    })

    act(() => {
      containerHarness.div.dispatchEvent(new WheelEvent('wheel', { deltaY: -15, bubbles: true }))
      containerHarness.div.dispatchEvent(new Event('scroll'))
      containerHarness.div.scrollTop = 385
    })

    containerHarness.setScrollHeight(810)

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages,
        sessionId: 'session-1',
        contentVersion: messages.length + 1,
        onScrollStateChange,
      })
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(385)

    act(() => {
      containerHarness.div.scrollTop = 365
    })

    expect(onScrollStateChange).not.toHaveBeenCalledWith(true)

    act(() => {
      containerHarness.div.scrollTop = 260
    })

    expect(onScrollStateChange).toHaveBeenCalledWith(true)

    onScrollStateChange.mockClear()

    act(() => {
      containerHarness.div.scrollTop = 320
    })

    expect(onScrollStateChange).not.toHaveBeenCalledWith(false)

    containerHarness.setScrollHeight(1000)

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages,
        sessionId: 'session-1',
        contentVersion: messages.length + 2,
        onScrollStateChange,
      })
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(320)
  })

  it('ignores desktop mouse drags and right-click pointerdowns while following', () => {
    const messages = [createMessage('1', 'user')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      vi.advanceTimersByTime(100)
    })

    act(() => {
      containerHarness.div.dispatchEvent(new PointerEvent('pointerdown', {
        pointerType: 'mouse',
        button: 0,
        clientX: 10,
        clientY: 200,
        bubbles: true,
      }))
      containerHarness.div.dispatchEvent(new PointerEvent('pointermove', {
        pointerType: 'mouse',
        button: 0,
        clientX: 40,
        clientY: 320,
        bubbles: true,
      }))
    })

    expect(onScrollStateChange).not.toHaveBeenCalledWith(true)

    act(() => {
      window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'mouse', button: 0, bubbles: true }))
    })

    containerHarness.setScrollHeight(1000)

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages,
        sessionId: 'session-1',
        contentVersion: messages.length + 1,
        onScrollStateChange,
      })
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(600)

    act(() => {
      containerHarness.div.dispatchEvent(new PointerEvent('pointerdown', {
        pointerType: 'mouse',
        button: 2,
        clientX: 10,
        clientY: 200,
        bubbles: true,
      }))
    })

    containerHarness.setScrollHeight(1200)

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages,
        sessionId: 'session-1',
        contentVersion: messages.length + 2,
        onScrollStateChange,
      })
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(800)
  })

  it('resumes following after a window pointerup with no text selection', () => {
    const messages = [createMessage('1', 'user')]
    const { renderResult, containerHarness } = setupHook(messages)

    act(() => {
      vi.advanceTimersByTime(100)
    })

    act(() => {
      containerHarness.div.dispatchEvent(new PointerEvent('pointerdown', {
        pointerType: 'mouse',
        button: 0,
        clientX: 10,
        clientY: 200,
        bubbles: true,
      }))
    })

    containerHarness.setScrollHeight(1000)

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages,
        sessionId: 'session-1',
        contentVersion: messages.length + 1,
      })
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(400)

    act(() => {
      window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'mouse', button: 0, bubbles: true }))
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(600)
  })

  it('ignores horizontal wheel, non-scrollable container, nested scrollers and editable targets', () => {
    const messages = [createMessage('1', 'user')]
    const { containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      vi.advanceTimersByTime(100)
    })

    act(() => {
      containerHarness.div.dispatchEvent(new WheelEvent('wheel', { deltaX: -80, deltaY: -20, bubbles: true }))
    })
    expect(onScrollStateChange).not.toHaveBeenCalledWith(true)

    const nested = document.createElement('div')
    nested.style.overflowY = 'auto'
    Object.defineProperty(nested, 'scrollHeight', { configurable: true, value: 500 })
    Object.defineProperty(nested, 'clientHeight', { configurable: true, value: 200 })
    Object.defineProperty(nested, 'scrollTop', { configurable: true, value: 50 })
    containerHarness.div.appendChild(nested)

    act(() => {
      nested.dispatchEvent(new WheelEvent('wheel', { deltaY: -50, bubbles: true }))
    })
    expect(onScrollStateChange).not.toHaveBeenCalledWith(true)

    const textarea = document.createElement('textarea')
    containerHarness.div.appendChild(textarea)

    act(() => {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
    })
    expect(onScrollStateChange).not.toHaveBeenCalledWith(true)

    containerHarness.setScrollHeight(400)

    act(() => {
      containerHarness.div.dispatchEvent(new WheelEvent('wheel', { deltaY: -50, bubbles: true }))
    })
    expect(onScrollStateChange).not.toHaveBeenCalledWith(true)
  })

  it('clears the scrolled-up state when moving to a loading session', () => {
    const messages = [createMessage('1', 'user')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages, { sessionId: 'session-1' })

    act(() => {
      vi.advanceTimersByTime(100)
    })

    act(() => {
      containerHarness.div.scrollTop = 100
    })
    expect(onScrollStateChange).toHaveBeenCalledWith(true)

    onScrollStateChange.mockClear()

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: false,
        messages: [],
        sessionId: 'session-2',
        contentVersion: 0,
        onScrollStateChange,
      })
    })

    expect(onScrollStateChange).toHaveBeenCalledWith(false)
  })

  it('re-engages when content shrinks back to the bottom while disengaged', () => {
    const messages = [createMessage('1', 'user')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      vi.advanceTimersByTime(100)
    })

    act(() => {
      containerHarness.div.scrollTop = 0
    })
    expect(onScrollStateChange).toHaveBeenCalledWith(true)

    onScrollStateChange.mockClear()
    containerHarness.setScrollHeight(400)

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages,
        sessionId: 'session-1',
        contentVersion: messages.length,
        layoutVersion: '1',
        onScrollStateChange,
      })
    })

    expect(onScrollStateChange).toHaveBeenCalledWith(false)
  })

  it('follows the bottom when layoutVersion changes while engaged', () => {
    const messages = [createMessage('1', 'user')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      vi.advanceTimersByTime(100)
    })

    containerHarness.setScrollHeight(1000)

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages,
        sessionId: 'session-1',
        contentVersion: messages.length,
        layoutVersion: '1',
        onScrollStateChange,
      })
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(600)
  })

  it('stays put when layoutVersion changes while disengaged', () => {
    const messages = [createMessage('1', 'user')]
    const { renderResult, containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      vi.advanceTimersByTime(100)
    })

    act(() => {
      containerHarness.div.scrollTop = 100
    })

    containerHarness.setScrollHeight(1200)

    act(() => {
      renderResult.rerender({
        container: containerHarness.div,
        isContentReady: true,
        messages,
        sessionId: 'session-1',
        contentVersion: messages.length,
        layoutVersion: '1',
        onScrollStateChange,
      })
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(100)
  })

  it('tracks content growth reported by ResizeObserver while engaged or disengaged', () => {
    const observer = installResizeObserver()
    const messages = [createMessage('1', 'user')]
    const { containerHarness, onScrollStateChange } = setupHook(messages)

    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(containerHarness.getScrollTop()).toBe(400)

    containerHarness.setScrollHeight(1000)
    observer.reportHeight(1000)

    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(containerHarness.getScrollTop()).toBe(600)

    act(() => {
      containerHarness.div.scrollTop = 100
    })
    expect(onScrollStateChange).toHaveBeenCalledWith(true)

    containerHarness.setScrollHeight(1200)
    observer.reportHeight(1200)
    expect(containerHarness.getScrollTop()).toBe(100)

    onScrollStateChange.mockClear()
    containerHarness.setScrollHeight(400)
    observer.reportHeight(400)
    expect(onScrollStateChange).toHaveBeenCalledWith(false)
  })

  it('does not jump to the bottom when a click inside the transcript expands child content', async () => {
    const callbacks = new Map<Element, { callback: ResizeObserverCallback, observer: ResizeObserver }>()
    class TargetedResizeObserver implements ResizeObserver {
      private readonly callback: ResizeObserverCallback

      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
      }

      observe(element: Element) {
        callbacks.set(element, { callback: this.callback, observer: this })
      }

      unobserve(element: Element) {
        callbacks.delete(element)
      }

      disconnect() {
        callbacks.clear()
      }
    }
    vi.stubGlobal('ResizeObserver', TargetedResizeObserver)

    const messages = [createMessage('1', 'user')]
    const { containerHarness } = setupHook(messages)
    const content = document.createElement('div')
    containerHarness.div.appendChild(content)

    await act(async () => {
      await Promise.resolve()
      vi.advanceTimersByTime(100)
    })
    expect(containerHarness.getScrollTop()).toBe(400)

    const childObserver = callbacks.get(content)
    expect(childObserver).toBeDefined()

    act(() => {
      content.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', button: 0, bubbles: true }))
      window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'mouse', button: 0, bubbles: true }))
      content.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      containerHarness.setScrollHeight(1200)
      if (childObserver) {
        const entry: ResizeObserverEntry = {
          target: content,
          contentRect: content.getBoundingClientRect(),
          borderBoxSize: [{ blockSize: 1200, inlineSize: 0 }],
          contentBoxSize: [{ blockSize: 1200, inlineSize: 0 }],
          devicePixelContentBoxSize: [{ blockSize: 1200, inlineSize: 0 }],
        }
        childObserver.callback([entry], childObserver.observer)
      }
      vi.advanceTimersByTime(100)
    })

    expect(containerHarness.getScrollTop()).toBe(400)
  })
})
