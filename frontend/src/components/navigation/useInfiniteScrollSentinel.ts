import { useEffect, useState, type RefCallback } from 'react'

interface UseInfiniteScrollSentinelOptions {
  enabled: boolean
  onLoadMore: () => void
  rootMargin?: string
  thresholdPx?: number
}

function findScrollContainer(node: HTMLElement | null): HTMLElement | null {
  let current = node?.parentElement ?? null
  while (current) {
    const { overflowY } = window.getComputedStyle(current)
    if (overflowY === 'auto' || overflowY === 'scroll') return current
    current = current.parentElement
  }
  return null
}

export function useInfiniteScrollSentinel({
  enabled,
  onLoadMore,
  rootMargin = '240px',
  thresholdPx = 240,
}: UseInfiniteScrollSentinelOptions): RefCallback<HTMLDivElement> {
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!enabled || !sentinel) return
    const scrollContainer = findScrollContainer(sentinel)
    const isNearBottom = () => {
      if (!scrollContainer) return false
      return (
        scrollContainer.scrollHeight -
          scrollContainer.scrollTop -
          scrollContainer.clientHeight <=
        thresholdPx
      )
    }

    let requested = false
    const requestMore = () => {
      if (requested) return
      requested = true
      onLoadMore()
    }

    let observer: IntersectionObserver | null = null
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) requestMore()
        },
        { root: scrollContainer, rootMargin },
      )
      observer.observe(sentinel)
    }

    const handleScroll = () => {
      if (isNearBottom()) requestMore()
    }
    scrollContainer?.addEventListener('scroll', handleScroll, { passive: true })

    if (
      scrollContainer &&
      scrollContainer.scrollHeight > 0 &&
      scrollContainer.clientHeight > 0 &&
      isNearBottom()
    ) {
      requestMore()
    }

    return () => {
      observer?.disconnect()
      scrollContainer?.removeEventListener('scroll', handleScroll)
    }
  }, [enabled, sentinel, onLoadMore, rootMargin, thresholdPx])

  return setSentinel
}
