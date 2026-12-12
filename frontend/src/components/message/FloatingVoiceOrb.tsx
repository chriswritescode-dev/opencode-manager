import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { LoaderCircle, Pause, Pencil, Play, Volume2, VolumeX, X } from 'lucide-react'
import { SquareFill } from '@/components/ui/square-fill'
import type { VoiceConversationController } from '@/hooks/useVoiceConversation'
import { cn } from '@/lib/utils'
import { PHASE_ICONS, PHASE_PRESENTATION } from './voicePhasePresentation'

const FALLBACK_PILL_WIDTH = 260
const FALLBACK_PILL_HEIGHT = 48
const EDGE_MARGIN = 8
const DRAG_SLOP = 8

interface SafeAreaInsets {
  top: number
  right: number
  bottom: number
  left: number
}

interface PillDrag {
  pointerId: number
  startX: number
  startY: number
  originLeft: number
  originTop: number
  width: number
  height: number
  insets: SafeAreaInsets
  moved: boolean
}

interface PillPosition {
  left: number
  top: number
}

const ZERO_INSETS: SafeAreaInsets = { top: 0, right: 0, bottom: 0, left: 0 }

function readSafeAreaInsets(): SafeAreaInsets {
  if (typeof document === 'undefined') return ZERO_INSETS
  const probe = document.createElement('div')
  probe.style.cssText = [
    'position:fixed',
    'visibility:hidden',
    'pointer-events:none',
    'padding-top:env(safe-area-inset-top)',
    'padding-right:env(safe-area-inset-right)',
    'padding-bottom:env(safe-area-inset-bottom)',
    'padding-left:env(safe-area-inset-left)',
  ].join(';')
  document.body.appendChild(probe)
  const computed = getComputedStyle(probe)
  const inset = (value: string) => {
    const parsed = Number.parseFloat(value)
    return Number.isFinite(parsed) ? parsed : 0
  }
  const insets = {
    top: inset(computed.paddingTop),
    right: inset(computed.paddingRight),
    bottom: inset(computed.paddingBottom),
    left: inset(computed.paddingLeft),
  }
  probe.remove()
  return insets
}

function clampAxis(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function clampPosition(
  left: number,
  top: number,
  insets: SafeAreaInsets,
  width: number,
  height: number,
): PillPosition {
  const viewportWidth = typeof window === 'undefined' ? 0 : window.innerWidth
  const viewportHeight = typeof window === 'undefined' ? 0 : window.innerHeight
  const minLeft = insets.left + EDGE_MARGIN
  const minTop = insets.top + EDGE_MARGIN
  return {
    left: clampAxis(left, minLeft, Math.max(minLeft, viewportWidth - width - insets.right - EDGE_MARGIN)),
    top: clampAxis(top, minTop, Math.max(minTop, viewportHeight - height - insets.bottom - EDGE_MARGIN)),
  }
}

interface PillButtonProps {
  label: string
  onClick: () => void
  pressed?: boolean
  destructive?: boolean
  children: ReactNode
}

function PillButton({ label, onClick, pressed, destructive = false, children }: PillButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-full border transition-colors',
        destructive
          ? 'border-transparent text-muted-foreground hover:bg-destructive/10 hover:text-destructive'
          : pressed
            ? 'border-primary/60 bg-primary/20 text-foreground'
            : 'border-border bg-muted/60 text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
    >
      {children}
    </button>
  )
}

export interface FloatingVoiceOrbProps {
  controller: VoiceConversationController
  overlayActive?: boolean
}

export function FloatingVoiceOrb({ controller, overlayActive = false }: FloatingVoiceOrbProps) {
  const [position, setPosition] = useState<PillPosition | null>(null)
  const dragRef = useRef<PillDrag | null>(null)
  const suppressClickRef = useRef(false)
  const pillRef = useRef<HTMLDivElement | null>(null)
  const hasDraggedPosition = position !== null

  useEffect(() => {
    if (!hasDraggedPosition || overlayActive) return
    const node = pillRef.current
    if (!node) return
    const reclamp = () => {
      const rect = node.getBoundingClientRect()
      const width = rect.width || FALLBACK_PILL_WIDTH
      const height = rect.height || FALLBACK_PILL_HEIGHT
      const insets = readSafeAreaInsets()
      setPosition((current) => {
        if (!current) return current
        const next = clampPosition(current.left, current.top, insets, width, height)
        return next.left === current.left && next.top === current.top ? current : next
      })
    }
    reclamp()
    const observer = 'ResizeObserver' in globalThis ? new ResizeObserver(reclamp) : null
    observer?.observe(node)
    window.addEventListener('resize', reclamp)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', reclamp)
    }
  }, [overlayActive, hasDraggedPosition])

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    suppressClickRef.current = false
    const rect = event.currentTarget.getBoundingClientRect()
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originLeft: rect.left,
      originTop: rect.top,
      width: rect.width || FALLBACK_PILL_WIDTH,
      height: rect.height || FALLBACK_PILL_HEIGHT,
      insets: readSafeAreaInsets(),
      moved: false,
    }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const deltaX = event.clientX - drag.startX
    const deltaY = event.clientY - drag.startY
    if (!drag.moved && Math.hypot(deltaX, deltaY) < DRAG_SLOP) return
    if (!drag.moved) event.currentTarget.setPointerCapture?.(event.pointerId)
    drag.moved = true
    setPosition(
      clampPosition(drag.originLeft + deltaX, drag.originTop + deltaY, drag.insets, drag.width, drag.height),
    )
  }

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (drag.moved) {
      event.currentTarget.releasePointerCapture?.(event.pointerId)
      suppressClickRef.current = true
    }
    dragRef.current = null
  }

  const runGuarded = (action: () => void) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    action()
  }

  const pillStyle: CSSProperties = position
    ? { left: `${position.left}px`, top: `${position.top}px` }
    : {
        top: 'calc(var(--safe-area-top) + 3.5rem)',
        right: 'calc(env(safe-area-inset-right) + 0.75rem)',
      }

  const {
    phase,
    label,
    hint,
    orbLabel,
    liveTranscript,
    canEditInTextBox,
    canStopAgent,
    hasHeldReading,
    readRepliesAloud,
    canReadRepliesAloud,
    notice,
  } = controller
  const paused = phase === 'paused'
  const presentation = PHASE_PRESENTATION[phase]
  const Glyph = PHASE_ICONS[phase]
  const motion = cn(presentation.animation, 'motion-reduce:animate-none')

  if (overlayActive) return null

  return createPortal(
    <div
      ref={pillRef}
      data-testid="floating-voice-orb"
      role="group"
      aria-label="Voice conversation"
      style={pillStyle}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className="fixed z-[60] flex max-w-[calc(100vw-1.5rem)] touch-none select-none items-center gap-1.5 rounded-full border border-border bg-card/95 p-1.5 shadow-lg backdrop-blur-md"
    >
      <button
        type="button"
        aria-label={orbLabel}
        aria-busy={phase === 'sending'}
        onClick={() => runGuarded(controller.tapOrb)}
        className={cn(
          'relative flex size-9 shrink-0 items-center justify-center rounded-full transition-opacity',
          paused && 'opacity-50',
        )}
      >
        <span aria-hidden="true" className={cn('absolute inset-0 rounded-full', presentation.halo, motion)} />
        <span
          aria-hidden="true"
          className={cn(
            'relative flex size-7 items-center justify-center rounded-full',
            presentation.core,
            motion,
          )}
        >
          {phase === 'sending' ? (
            <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />
          ) : (
            <Glyph className="size-3.5" />
          )}
        </span>
      </button>
      <div role="status" aria-live="polite" className="min-w-0 max-w-[136px] px-1">
        <p title={hint || label} className="truncate text-xs font-medium text-foreground">
          {liveTranscript || notice || label}
        </p>
      </div>
      {canStopAgent ? (
        <PillButton label="Stop the agent" onClick={() => runGuarded(controller.stopAgent)}>
          <SquareFill className="size-3.5" />
        </PillButton>
      ) : null}
      {canEditInTextBox ? (
        <PillButton label="Edit in text box" onClick={() => runGuarded(controller.editInTextBox)}>
          <Pencil className="size-4" />
        </PillButton>
      ) : null}
      {canReadRepliesAloud ? (
        <PillButton
          label="Read replies aloud"
          onClick={() => runGuarded(controller.toggleReadRepliesAloud)}
          pressed={readRepliesAloud}
        >
          {readRepliesAloud ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
        </PillButton>
      ) : null}
      {paused ? (
        <PillButton
          label={hasHeldReading ? 'Continue reading' : 'Resume'}
          onClick={() => runGuarded(controller.resume)}
        >
          <Play className="size-4" />
        </PillButton>
      ) : (
        <PillButton label="Pause voice conversation" onClick={() => runGuarded(controller.pause)}>
          <Pause className="size-4" />
        </PillButton>
      )}
      <PillButton label="End voice conversation" onClick={() => runGuarded(controller.exit)} destructive>
        <X className="size-4" />
      </PillButton>
    </div>,
    document.body,
  )
}
