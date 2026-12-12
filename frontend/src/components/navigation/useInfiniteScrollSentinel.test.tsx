import { act, fireEvent, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useInfiniteScrollSentinel } from './useInfiniteScrollSentinel'

type ObserverEntry = Pick<IntersectionObserverEntry, 'isIntersecting'>
type ObserverCallback = (entries: ObserverEntry[]) => void

const observers: ObserverCallback[] = []

class FakeIntersectionObserver {
  root = null
  rootMargin = ''
  thresholds = []

  constructor(callback: ObserverCallback) {
    observers.push(callback)
  }

  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return []
  }
}

let scroller: HTMLDivElement
let sentinel: HTMLDivElement

function setScroll(position: { scrollTop: number; scrollHeight?: number; clientHeight?: number }): void {
  Object.defineProperty(scroller, 'scrollHeight', {
    value: position.scrollHeight ?? 1000,
    configurable: true,
  })
  Object.defineProperty(scroller, 'clientHeight', {
    value: position.clientHeight ?? 400,
    configurable: true,
  })
  Object.defineProperty(scroller, 'scrollTop', { value: position.scrollTop, configurable: true })
}

function intersect(): void {
  const callback = observers[observers.length - 1]
  if (!callback) throw new Error('No IntersectionObserver registered')
  callback([{ isIntersecting: true }])
}

function renderSentinel(enabled: boolean, onLoadMore: () => void) {
  const hook = renderHook(
    ({ active }: { active: boolean }) =>
      useInfiniteScrollSentinel({ enabled: active, onLoadMore }),
    { initialProps: { active: enabled } },
  )
  act(() => {
    hook.result.current(sentinel)
  })
  return hook
}

beforeEach(() => {
  observers.length = 0
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
  scroller = document.createElement('div')
  scroller.style.overflowY = 'auto'
  sentinel = document.createElement('div')
  scroller.appendChild(sentinel)
  document.body.appendChild(scroller)
})

afterEach(() => {
  scroller.remove()
})

describe('useInfiniteScrollSentinel', () => {
  it('fires onLoadMore once for rapid scrolls and an intersection in the same enabled cycle', () => {
    const onLoadMore = vi.fn()
    setScroll({ scrollTop: 0 })
    renderSentinel(true, onLoadMore)

    expect(onLoadMore).not.toHaveBeenCalled()

    setScroll({ scrollTop: 900 })
    act(() => {
      fireEvent.scroll(scroller)
      fireEvent.scroll(scroller)
      fireEvent.scroll(scroller)
      intersect()
    })

    expect(onLoadMore).toHaveBeenCalledTimes(1)
  })

  it('allows another load after enabled toggles false and true', () => {
    const onLoadMore = vi.fn()
    setScroll({ scrollTop: 0 })
    const hook = renderSentinel(true, onLoadMore)

    setScroll({ scrollTop: 900 })
    act(() => {
      fireEvent.scroll(scroller)
    })
    expect(onLoadMore).toHaveBeenCalledTimes(1)

    act(() => {
      hook.rerender({ active: false })
    })
    act(() => {
      fireEvent.scroll(scroller)
      intersect()
    })
    expect(onLoadMore).toHaveBeenCalledTimes(1)

    setScroll({ scrollTop: 0 })
    act(() => {
      hook.rerender({ active: true })
    })
    expect(onLoadMore).toHaveBeenCalledTimes(1)

    setScroll({ scrollTop: 900 })
    act(() => {
      fireEvent.scroll(scroller)
    })
    expect(onLoadMore).toHaveBeenCalledTimes(2)
  })
})
