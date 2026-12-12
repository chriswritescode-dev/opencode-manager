import { useRef, useEffect, useCallback } from 'react'
import type { SessionMessageInfo } from '@opencode-manager/shared/opencode'

const SCROLL_LOCK_MS = 300
const BOTTOM_THRESHOLD_PX = 48
export const SHOW_SCROLL_BUTTON_THRESHOLD_PX = 120
const SCROLL_TO_BOTTOM_FRAME_COUNT = 2
const MIN_SCROLL_UP_DISENGAGE_PX = 12

function getDistanceFromBottom(container: HTMLElement): number {
  return Math.max(0, container.scrollHeight - container.scrollTop - container.clientHeight)
}

function isScrollableContainer(container: HTMLElement): boolean {
  return container.scrollHeight > container.clientHeight + 1
}

function hasScrollableAncestorForScrollUp(target: EventTarget | null, boundary: HTMLElement): boolean {
  let node = target instanceof HTMLElement ? target : null
  while (node && node !== boundary) {
    if (node.scrollTop > 0 && node.scrollHeight > node.clientHeight + 1) {
      const { overflowY } = window.getComputedStyle(node)
      if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
        return true
      }
    }
    node = node.parentElement
  }
  return false
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.tagName === 'SELECT'
}

function hasActiveSelectionInside(container: HTMLElement): boolean {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false
  const { anchorNode } = selection
  return anchorNode !== null && container.contains(anchorNode)
}

interface UseAutoScrollOptions {
  container?: HTMLDivElement | null
  messages?: SessionMessageInfo[]
  sessionId?: string
  contentVersion?: number
  layoutVersion?: string | number
  isContentReady: boolean
  onScrollStateChange?: (isScrolledUp: boolean) => void
}

interface UseAutoScrollReturn {
  scrollToBottom: () => void
  scrollByUser: (delta: number) => void
  disengage: () => void
}

export function useAutoScroll({
  container,
  messages,
  sessionId,
  contentVersion,
  layoutVersion,
  isContentReady,
  onScrollStateChange
}: UseAutoScrollOptions): UseAutoScrollReturn {
  const lastMessageCountRef = useRef(0)
  const lastMessageIdRef = useRef<string | undefined>(undefined)
  const hasInitialScrolledRef = useRef(false)
  const userScrolledAtRef = useRef(0)
  const userDisengagedRef = useRef(false)
  const pointerStartXRef = useRef<number | null>(null)
  const pointerStartYRef = useRef<number | null>(null)
  const pointerActiveRef = useRef(false)
  const touchStartXRef = useRef<number | null>(null)
  const touchStartYRef = useRef<number | null>(null)
  const touchActiveRef = useRef(false)
  const onScrollStateChangeRef = useRef(onScrollStateChange)
  const scrollRequestIdRef = useRef(0)
  const isScrollButtonVisibleRef = useRef(false)
  const lastScrollTopRef = useRef(0)
  const lastDistanceFromBottomRef = useRef(0)
  const explicitJumpRequestIdRef = useRef(0)
  const pendingFollowRef = useRef(false)
  const lastContainerClickAtRef = useRef(0)
  const isContentReadyRef = useRef(isContentReady)

  onScrollStateChangeRef.current = onScrollStateChange
  isContentReadyRef.current = isContentReady

  const reengage = useCallback(() => {
    userScrolledAtRef.current = 0
    userDisengagedRef.current = false
    if (isScrollButtonVisibleRef.current) {
      isScrollButtonVisibleRef.current = false
      onScrollStateChangeRef.current?.(false)
    }
  }, [])

  const syncScrollButtonVisibility = useCallback((distanceFromBottom: number) => {
    if (!userDisengagedRef.current || isScrollButtonVisibleRef.current) return
    if (distanceFromBottom > SHOW_SCROLL_BUTTON_THRESHOLD_PX) {
      isScrollButtonVisibleRef.current = true
      onScrollStateChangeRef.current?.(true)
    }
  }, [])

  const applyScrollToBottom = useCallback((element: HTMLDivElement) => {
    element.scrollTop = element.scrollHeight
    lastScrollTopRef.current = element.scrollTop
    lastDistanceFromBottomRef.current = getDistanceFromBottom(element)
  }, [])

  const scheduleScrollToBottom = useCallback((explicitJump: boolean) => {
    if (!container) return
    userScrolledAtRef.current = 0
    userDisengagedRef.current = false
    pendingFollowRef.current = false
    isScrollButtonVisibleRef.current = false
    if (explicitJump) {
      lastContainerClickAtRef.current = 0
      pointerStartXRef.current = null
      pointerStartYRef.current = null
      pointerActiveRef.current = false
      touchStartXRef.current = null
      touchStartYRef.current = null
      touchActiveRef.current = false
    }
    const scrollRequestId = scrollRequestIdRef.current + 1
    scrollRequestIdRef.current = scrollRequestId
    explicitJumpRequestIdRef.current = explicitJump ? scrollRequestId : 0

    applyScrollToBottom(container)

    let frameCount = 0
    const scrollAfterLayout = () => {
      if (scrollRequestIdRef.current !== scrollRequestId) return
      applyScrollToBottom(container)
      frameCount += 1
      if (frameCount < SCROLL_TO_BOTTOM_FRAME_COUNT) {
        requestAnimationFrame(scrollAfterLayout)
        return
      }
      if (explicitJumpRequestIdRef.current === scrollRequestId) {
        explicitJumpRequestIdRef.current = 0
      }
    }
    requestAnimationFrame(scrollAfterLayout)
    onScrollStateChangeRef.current?.(false)
  }, [container, applyScrollToBottom])

  const scrollToBottom = useCallback(() => scheduleScrollToBottom(true), [scheduleScrollToBottom])
  const followBottom = useCallback(() => scheduleScrollToBottom(false), [scheduleScrollToBottom])

  const markDisengaged = useCallback(() => {
    if (!container) return
    const distanceFromBottom = getDistanceFromBottom(container)
    lastScrollTopRef.current = container.scrollTop
    lastDistanceFromBottomRef.current = distanceFromBottom
    userScrolledAtRef.current = Date.now()
    scrollRequestIdRef.current += 1
    explicitJumpRequestIdRef.current = 0
    pendingFollowRef.current = false
    userDisengagedRef.current = true
    syncScrollButtonVisibility(distanceFromBottom)
  }, [container, syncScrollButtonVisibility])

  const reconcileAfterLayoutChange = useCallback(() => {
    if (!container) return
    if (userDisengagedRef.current) {
      const distanceFromBottom = getDistanceFromBottom(container)
      lastScrollTopRef.current = container.scrollTop
      lastDistanceFromBottomRef.current = distanceFromBottom
      const canReengageOnShrink = !isScrollableContainer(container) || isScrollButtonVisibleRef.current
      if (distanceFromBottom < BOTTOM_THRESHOLD_PX && canReengageOnShrink) {
        reengage()
        return
      }
      syncScrollButtonVisibility(distanceFromBottom)
      return
    }

    const recentlyScrolled = Date.now() - userScrolledAtRef.current < SCROLL_LOCK_MS
    if (recentlyScrolled || pointerActiveRef.current || touchActiveRef.current) {
      pendingFollowRef.current = true
      return
    }

    followBottom()
  }, [container, followBottom, reengage, syncScrollButtonVisibility])

  const scrollByUser = useCallback((delta: number) => {
    if (!container) return
    if (delta < 0) {
      markDisengaged()
    }
    container.scrollBy({ top: delta })
  }, [container, markDisengaged])

  useEffect(() => {
    lastMessageCountRef.current = 0
    lastMessageIdRef.current = undefined
    hasInitialScrolledRef.current = false
    userScrolledAtRef.current = 0
    userDisengagedRef.current = false
    pointerStartXRef.current = null
    pointerStartYRef.current = null
    pointerActiveRef.current = false
    touchStartXRef.current = null
    touchStartYRef.current = null
    touchActiveRef.current = false
    pendingFollowRef.current = false
    lastContainerClickAtRef.current = 0
    lastScrollTopRef.current = 0
    lastDistanceFromBottomRef.current = 0
    scrollRequestIdRef.current += 1
    explicitJumpRequestIdRef.current = 0
    isScrollButtonVisibleRef.current = false
    onScrollStateChangeRef.current?.(false)
  }, [sessionId])

  useEffect(() => {
    if (!container) return

    lastScrollTopRef.current = container.scrollTop
    lastDistanceFromBottomRef.current = getDistanceFromBottom(container)

    const handlePointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return
      pointerStartXRef.current = e.clientX
      pointerStartYRef.current = e.clientY
      pointerActiveRef.current = true
      scrollRequestIdRef.current += 1
      explicitJumpRequestIdRef.current = 0
    }

    const handlePointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return
      if (pointerStartXRef.current === null || pointerStartYRef.current === null) return
      const deltaX = e.clientX - pointerStartXRef.current
      const deltaY = e.clientY - pointerStartYRef.current
      if (
        deltaY > 4
        && Math.abs(deltaX) <= Math.abs(deltaY)
        && isScrollableContainer(container)
        && !hasScrollableAncestorForScrollUp(e.target, container)
      ) {
        markDisengaged()
      }
    }

    const handlePointerEnd = () => {
      pointerStartXRef.current = null
      pointerStartYRef.current = null
      pointerActiveRef.current = false
      if (
        pendingFollowRef.current
        && !userDisengagedRef.current
        && !touchActiveRef.current
        && !hasActiveSelectionInside(container)
      ) {
        pendingFollowRef.current = false
        followBottom()
      }
    }

    const handleTouchStart = (e: TouchEvent) => {
      const touch = e.touches[0]
      if (!touch) return
      touchStartXRef.current = touch.clientX
      touchStartYRef.current = touch.clientY
      touchActiveRef.current = true
      scrollRequestIdRef.current += 1
      explicitJumpRequestIdRef.current = 0
    }

    const handleTouchMove = (e: TouchEvent) => {
      const touch = e.touches[0]
      if (!touch || touchStartXRef.current === null || touchStartYRef.current === null) return
      const deltaX = touch.clientX - touchStartXRef.current
      const deltaY = touch.clientY - touchStartYRef.current
      if (
        deltaY > 4
        && Math.abs(deltaX) <= Math.abs(deltaY)
        && isScrollableContainer(container)
        && !hasScrollableAncestorForScrollUp(e.target, container)
      ) {
        markDisengaged()
      }
    }

    const handleTouchEnd = () => {
      touchStartXRef.current = null
      touchStartYRef.current = null
      touchActiveRef.current = false
      if (pendingFollowRef.current && !userDisengagedRef.current && !pointerActiveRef.current) {
        pendingFollowRef.current = false
        followBottom()
      }
    }

    const handleWheel = (e: WheelEvent) => {
      if (
        e.deltaY < 0
        && Math.abs(e.deltaX) <= Math.abs(e.deltaY)
        && isScrollableContainer(container)
        && !hasScrollableAncestorForScrollUp(e.target, container)
      ) {
        markDisengaged()
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        ['PageUp', 'ArrowUp', 'Home'].includes(e.key)
        && !isEditableTarget(e.target)
        && isScrollableContainer(container)
      ) {
        markDisengaged()
      }
    }

    const handleScroll = () => {
      const scrollTop = container.scrollTop
      const distanceFromBottom = getDistanceFromBottom(container)
      const prevScrollTop = lastScrollTopRef.current
      const prevDistanceFromBottom = lastDistanceFromBottomRef.current
      lastScrollTopRef.current = scrollTop
      lastDistanceFromBottomRef.current = distanceFromBottom

      if (!hasInitialScrolledRef.current) return

      const movedUp = scrollTop < prevScrollTop && distanceFromBottom > prevDistanceFromBottom
      const movedDown = scrollTop > prevScrollTop || distanceFromBottom < prevDistanceFromBottom
      const isAtBottom = distanceFromBottom < BOTTOM_THRESHOLD_PX

      if (
        explicitJumpRequestIdRef.current !== 0
        && scrollRequestIdRef.current === explicitJumpRequestIdRef.current
      ) {
        if (isAtBottom) {
          reengage()
        }
        return
      }

      if (isAtBottom) {
        if (
          movedUp
          && distanceFromBottom >= MIN_SCROLL_UP_DISENGAGE_PX
          && !userDisengagedRef.current
        ) {
          userScrolledAtRef.current = Date.now()
          scrollRequestIdRef.current += 1
          pendingFollowRef.current = false
          userDisengagedRef.current = true
          return
        }
        if (movedDown && (userDisengagedRef.current || isScrollButtonVisibleRef.current)) {
          reengage()
        }
        return
      }

      if (movedUp && !userDisengagedRef.current) {
        userScrolledAtRef.current = Date.now()
        scrollRequestIdRef.current += 1
        pendingFollowRef.current = false
        userDisengagedRef.current = true
      }
      if (userDisengagedRef.current) {
        syncScrollButtonVisibility(distanceFromBottom)
      }
    }

    const handleContainerClick = () => {
      lastContainerClickAtRef.current = Date.now()
    }

    let resizeObserver: ResizeObserver | undefined
    let mutationObserver: MutationObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      let observedChild: Element | null = null
      const handleResize: ResizeObserverCallback = (entries) => {
        if (!isContentReadyRef.current || !hasInitialScrolledRef.current) return
        if (userDisengagedRef.current) {
          reconcileAfterLayoutChange()
          return
        }
        const containerResized = entries.some((entry) => entry.target === container)
        const clickedInsideRecently = Date.now() - lastContainerClickAtRef.current < SCROLL_LOCK_MS
        if (!containerResized && (pointerActiveRef.current || clickedInsideRecently)) {
          lastScrollTopRef.current = container.scrollTop
          lastDistanceFromBottomRef.current = getDistanceFromBottom(container)
          return
        }
        if (getDistanceFromBottom(container) > 1) {
          reconcileAfterLayoutChange()
          return
        }
        lastScrollTopRef.current = container.scrollTop
        lastDistanceFromBottomRef.current = getDistanceFromBottom(container)
      }
      resizeObserver = new ResizeObserver(handleResize)
      resizeObserver.observe(container)
      const observeFirstChild = () => {
        const child = container.firstElementChild
        if (child === observedChild) return
        if (observedChild) {
          resizeObserver?.unobserve(observedChild)
        }
        observedChild = child
        if (child) {
          resizeObserver?.observe(child)
        }
      }
      observeFirstChild()
      if (typeof MutationObserver !== 'undefined') {
        mutationObserver = new MutationObserver(observeFirstChild)
        mutationObserver.observe(container, { childList: true })
      }
    }

    container.addEventListener('click', handleContainerClick, { passive: true })
    container.addEventListener('pointerdown', handlePointerDown, { passive: true })
    container.addEventListener('pointermove', handlePointerMove, { passive: true })
    window.addEventListener('pointerup', handlePointerEnd)
    window.addEventListener('pointercancel', handlePointerEnd)
    window.addEventListener('blur', handlePointerEnd)
    window.addEventListener('contextmenu', handlePointerEnd)
    container.addEventListener('touchstart', handleTouchStart, { passive: true })
    container.addEventListener('touchmove', handleTouchMove, { passive: true })
    window.addEventListener('touchend', handleTouchEnd)
    window.addEventListener('touchcancel', handleTouchEnd)
    container.addEventListener('wheel', handleWheel, { passive: true })
    container.addEventListener('keydown', handleKeyDown)
    container.addEventListener('scroll', handleScroll, { passive: true })

    return () => {
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      container.removeEventListener('click', handleContainerClick)
      container.removeEventListener('pointerdown', handlePointerDown)
      container.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerEnd)
      window.removeEventListener('pointercancel', handlePointerEnd)
      window.removeEventListener('blur', handlePointerEnd)
      window.removeEventListener('contextmenu', handlePointerEnd)
      container.removeEventListener('touchstart', handleTouchStart)
      container.removeEventListener('touchmove', handleTouchMove)
      window.removeEventListener('touchend', handleTouchEnd)
      window.removeEventListener('touchcancel', handleTouchEnd)
      container.removeEventListener('wheel', handleWheel)
      container.removeEventListener('keydown', handleKeyDown)
      container.removeEventListener('scroll', handleScroll)
    }
  }, [container, markDisengaged, followBottom, reengage, reconcileAfterLayoutChange, syncScrollButtonVisibility])

  useEffect(() => {
    if (!container || !messages) return

    const currentCount = messages.length
    const prevCount = lastMessageCountRef.current
    lastMessageCountRef.current = currentCount

    const lastMessage = messages[currentCount - 1]
    const previousLastMessageId = lastMessageIdRef.current
    lastMessageIdRef.current = lastMessage?.id

    if (!isContentReady) return

    if (!hasInitialScrolledRef.current) {
      hasInitialScrolledRef.current = true
      if (currentCount > 0) {
        scrollToBottom()
        return
      }
    }

    if (
      currentCount > prevCount
      && lastMessage?.type === 'user'
      && lastMessage.id !== previousLastMessageId
    ) {
      scrollToBottom()
      return
    }

    reconcileAfterLayoutChange()
  }, [messages, container, sessionId, isContentReady, scrollToBottom, contentVersion, layoutVersion, reconcileAfterLayoutChange])

  return { scrollToBottom, scrollByUser, disengage: markDisengaged }
}
