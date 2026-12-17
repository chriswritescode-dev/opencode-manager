import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type TransitionEvent as ReactTransitionEvent,
} from 'react'
import { useNavigate } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { useMobile } from '@/hooks/useMobile'
import { useMobileDrawer } from '@/hooks/useMobileDrawer'
import { useSwipeNavigation } from '@/contexts/swipe-navigation-context'
import { hasOpenOverlay } from '@/lib/overlayFocus'
import {
  drawerGestureReducer,
  drawerWidth,
  initialDrawerGesture,
  type DrawerGestureEvent,
} from './drawerGesture'
import { MobileSessionDrawer } from './MobileSessionDrawer'

const LEFT_EDGE_GUARD_PX = 24
const INTERACTIVE_TARGET_SELECTOR = 'button, a, input, textarea, select, summary, label, [role="button"], [role="link"], [contenteditable="true"]'

function isStandalonePwa(): boolean {
  if (!('window' in globalThis)) return false
  return navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)')?.matches === true
}

function resolveTargetElement(target: EventTarget | null): Element | null {
  if (target instanceof Element) return target
  return target instanceof Node ? target.parentElement : null
}

function isInteractiveTarget(target: Element): boolean {
  return target.closest(INTERACTIVE_TARGET_SELECTOR) !== null
}

function isInsideIgnoredRegion(target: Element): boolean {
  return target.closest('[data-drawer-gesture="ignore"]') !== null
}

function hasScrolledHorizontalAncestor(target: Element, boundary: Element | null): boolean {
  let node: Element | null = target
  while (node && node !== boundary) {
    if (node.scrollWidth > node.clientWidth) {
      const style = window.getComputedStyle(node)
      if ((style.overflowX === 'auto' || style.overflowX === 'scroll') && node.scrollLeft > 0) return true
    }
    node = node.parentElement
  }
  return false
}

function hasActiveSelection(): boolean {
  if (!('window' in globalThis)) return false
  const selection = window.getSelection()
  return selection !== null && !selection.isCollapsed
}

function getDrawerWidth(): number {
  return drawerWidth(window.innerWidth)
}

interface MobileDrawerShellBodyProps {
  children: ReactNode
}

function MobileDrawerShellBody({ children }: MobileDrawerShellBodyProps) {
  const navigate = useNavigate()
  const swipeNav = useSwipeNavigation()
  const { isDrawerOpen, openDrawer, close } = useMobileDrawer()
  const shellRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const gestureRef = useRef(initialDrawerGesture)
  const draggingRef = useRef(false)
  const suppressScrimClickRef = useRef(false)
  const [gesture, setGesture] = useState(initialDrawerGesture)
  const [isAnimatingClose, setIsAnimatingClose] = useState(false)

  const [previousOpen, setPreviousOpen] = useState(isDrawerOpen)
  if (previousOpen !== isDrawerOpen) {
    setPreviousOpen(isDrawerOpen)
    setIsAnimatingClose(previousOpen && !isDrawerOpen)
  }

  useEffect(() => {
    if (!isAnimatingClose) return undefined
    const timer = setTimeout(() => setIsAnimatingClose(false), 250)
    return () => clearTimeout(timer)
  }, [isAnimatingClose])

  const send = (event: DrawerGestureEvent) => {
    const previous = gestureRef.current
    const next = drawerGestureReducer(previous, event)
    gestureRef.current = next
    if (previous.axis === 'horizontal' || next.axis === 'horizontal') setGesture(next)
    return next
  }

  useEffect(() => {
    if (!isDrawerOpen) return undefined
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      close()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isDrawerOpen, close])

  useEffect(() => {
    const shell = shellRef.current
    if (!shell || !isStandalonePwa()) return undefined
    const handleTouchStart = (event: TouchEvent) => {
      const touch = event.touches[0]
      if (event.touches.length !== 1) return
      if (!touch || touch.clientX > LEFT_EDGE_GUARD_PX) return
      const target = resolveTargetElement(event.target)
      if (!target) return
      if (!isDrawerOpen && hasOpenOverlay()) return
      if (swipeNav?.isSuspended()) return
      if (isInsideIgnoredRegion(target)) return
      if (isInteractiveTarget(target)) return
      if (hasScrolledHorizontalAncestor(target, cardRef.current)) return
      if (hasActiveSelection()) return
      event.preventDefault()
    }
    shell.addEventListener('touchstart', handleTouchStart, { passive: false })
    return () => shell.removeEventListener('touchstart', handleTouchStart)
  }, [isDrawerOpen, swipeNav])

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    suppressScrimClickRef.current = false
    draggingRef.current = false

    if (event.button !== 0) return
    const target = event.target
    if (!(target instanceof Element)) return
    if (!isDrawerOpen && hasOpenOverlay()) return
    if (swipeNav?.isSuspended()) return
    if (isInsideIgnoredRegion(target)) return
    if (hasScrolledHorizontalAncestor(target, cardRef.current)) return
    if (hasActiveSelection()) return

    send({
      type: 'start',
      x: event.clientX,
      y: event.clientY,
      t: event.timeStamp,
      open: isDrawerOpen,
      width: getDrawerWidth(),
    })
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const next = send({ type: 'move', x: event.clientX, y: event.clientY, t: event.timeStamp })
    if (next.axis !== 'horizontal' || next.phase !== 'tracking') return
    if (isAnimatingClose) setIsAnimatingClose(false)
    draggingRef.current = true
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.preventDefault()
  }

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const previous = gestureRef.current
    const next = send({ type: 'end', t: event.timeStamp })
    if (draggingRef.current) {
      suppressScrimClickRef.current = true
      event.currentTarget.releasePointerCapture?.(event.pointerId)
    }
    draggingRef.current = false

    if (next.intent === 'open') {
      const backTarget = swipeNav?.backTarget()
      if (backTarget) {
        if (previous.axis === 'horizontal' && previous.offset > 0) setIsAnimatingClose(true)
        navigate(backTarget)
      } else {
        openDrawer()
      }
    } else if (next.intent === 'close') {
      close()
    } else if (previous.axis === 'horizontal' && previous.offset > 0 && !isDrawerOpen) {
      setIsAnimatingClose(true)
    }
  }

  const handlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const previous = gestureRef.current
    send({ type: 'cancel' })
    draggingRef.current = false
    event.currentTarget.releasePointerCapture?.(event.pointerId)
    if (previous.axis === 'horizontal' && previous.offset > 0 && !isDrawerOpen) setIsAnimatingClose(true)
  }

  const handleScrimClick = () => {
    if (suppressScrimClickRef.current) {
      suppressScrimClickRef.current = false
      return
    }
    close()
  }

  const isDragging = gesture.phase === 'tracking' && gesture.axis === 'horizontal'
  const width = isDragging ? gesture.width : getDrawerWidth()
  const offset = isDragging ? gesture.offset : isDrawerOpen ? width : 0
  const progress = width > 0 ? Math.min(offset / width, 1) : 0
  const keepTransform = isDrawerOpen || isDragging || offset > 0 || isAnimatingClose

  const handleCardTransitionEnd = (event: ReactTransitionEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.propertyName !== 'transform') return
    if (!isDrawerOpen && !isDragging) setIsAnimatingClose(false)
  }

  return (
    <div
      ref={shellRef}
      className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
    >
      <MobileSessionDrawer isOpen={isDrawerOpen} progress={progress} onClose={close} isDragging={isDragging} />
      <div
        ref={cardRef}
        data-drawer-card=""
        inert={isDrawerOpen}
        onTransitionEnd={handleCardTransitionEnd}
        className={cn(
          'relative z-10 flex h-full w-full min-w-0 flex-col touch-pan-y bg-background',
          (offset > 0 || isDrawerOpen || isAnimatingClose) && 'overflow-hidden rounded-2xl',
        )}
        style={keepTransform
          ? {
              transform: `translateX(${offset}px)`,
              transition: isDragging ? undefined : 'transform 200ms ease-out',
            }
          : undefined}
      >
        {children}
      </div>
      <div
        data-drawer-scrim=""
        aria-hidden="true"
        onClick={handleScrimClick}
        className={cn(
          'absolute inset-0 z-30 touch-pan-y rounded-2xl bg-black/40',
          !isDrawerOpen && 'pointer-events-none',
        )}
        style={keepTransform
          ? {
              transform: `translateX(${offset}px)`,
              opacity: progress,
              transition: isDragging ? undefined : 'transform 200ms ease-out, opacity 200ms ease-out',
            }
          : { opacity: 0 }}
      />
    </div>
  )
}

export function MobileDrawerShell({ children }: { children: ReactNode }) {
  const isMobile = useMobile()

  if (!isMobile) return <>{children}</>

  return <MobileDrawerShellBody>{children}</MobileDrawerShellBody>
}
