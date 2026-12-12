import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Pause, Pencil, Play, Volume2, VolumeX, X } from 'lucide-react'
import { SquareFill } from '@/components/ui/square-fill'
import type { VoiceConversationController } from '@/hooks/useVoiceConversation'
import { cn } from '@/lib/utils'
import { VoiceConversationOrb } from './VoiceConversationOrb'

const ORB_SIZE = 72
const EDGE_MARGIN = 8
const DRAG_SLOP = 8

interface SafeAreaInsets {
  top: number
  right: number
  bottom: number
  left: number
}

interface OrbDrag {
  pointerId: number
  startX: number
  startY: number
  originLeft: number
  originTop: number
  insets: SafeAreaInsets
  moved: boolean
}

interface OrbPosition {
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

function clampPosition(left: number, top: number, insets: SafeAreaInsets): OrbPosition {
  const viewportWidth = typeof window === 'undefined' ? 0 : window.innerWidth
  const viewportHeight = typeof window === 'undefined' ? 0 : window.innerHeight
  const minLeft = insets.left + EDGE_MARGIN
  const minTop = insets.top + EDGE_MARGIN
  return {
    left: clampAxis(left, minLeft, Math.max(minLeft, viewportWidth - ORB_SIZE - insets.right - EDGE_MARGIN)),
    top: clampAxis(top, minTop, Math.max(minTop, viewportHeight - ORB_SIZE - insets.bottom - EDGE_MARGIN)),
  }
}

interface CardButtonProps {
  label: string
  onClick: () => void
  pressed?: boolean
  children: ReactNode
}

function CardButton({ label, onClick, pressed, children }: CardButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        'flex size-11 shrink-0 items-center justify-center rounded-full border transition-colors',
        pressed
          ? 'border-primary/60 bg-primary/20 text-foreground'
          : 'border-border bg-muted text-muted-foreground hover:bg-accent hover:text-foreground',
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
  const [expanded, setExpanded] = useState(false)
  const [position, setPosition] = useState<OrbPosition | null>(null)
  const dragRef = useRef<OrbDrag | null>(null)
  const suppressClickRef = useRef(false)

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    suppressClickRef.current = false
    const rect = event.currentTarget.getBoundingClientRect()
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originLeft: rect.left,
      originTop: rect.top,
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
    setPosition(clampPosition(drag.originLeft + deltaX, drag.originTop + deltaY, drag.insets))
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

  const handleOrbPress = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    setExpanded((value) => !value)
  }

  const orbStyle: CSSProperties = position
    ? { left: `${position.left}px`, top: `${position.top}px` }
    : {
        right: 'calc(env(safe-area-inset-right) + 1rem)',
        bottom: 'calc(env(safe-area-inset-bottom) + 6rem)',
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

  if (overlayActive) return null

  return createPortal(
    <>
      <div
        data-testid="floating-voice-orb"
        data-expanded={expanded ? 'true' : 'false'}
        style={orbStyle}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="fixed z-[60] touch-none select-none"
      >
        <VoiceConversationOrb phase={phase} label={orbLabel} onPress={handleOrbPress} />
      </div>
      {expanded ? (
        <div
          data-testid="floating-voice-card"
          role="group"
          aria-label="Voice conversation"
          className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+9.5rem)] z-[60] flex flex-col gap-3 rounded-2xl border border-border bg-card p-3 shadow-lg"
        >
          <div role="status" aria-live="polite" className="flex flex-col gap-1">
            <span className="text-sm font-semibold text-foreground">{label}</span>
            {liveTranscript ? (
              <span className="truncate text-xs text-muted-foreground">{liveTranscript}</span>
            ) : null}
            {notice ? <span className="text-xs text-muted-foreground">{notice}</span> : null}
            {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
          </div>
          <div className="flex items-center justify-evenly gap-1">
            {canEditInTextBox ? (
              <CardButton label="Edit in text box" onClick={controller.editInTextBox}>
                <Pencil className="size-5" />
              </CardButton>
            ) : null}
            {canStopAgent ? (
              <CardButton label="Stop the agent" onClick={controller.stopAgent}>
                <SquareFill className="size-4" />
              </CardButton>
            ) : null}
            {canReadRepliesAloud ? (
              <CardButton
                label="Read replies aloud"
                onClick={controller.toggleReadRepliesAloud}
                pressed={readRepliesAloud}
              >
                {readRepliesAloud ? <Volume2 className="size-5" /> : <VolumeX className="size-5" />}
              </CardButton>
            ) : null}
            {paused ? (
              <CardButton
                label={hasHeldReading ? 'Continue reading' : 'Resume'}
                onClick={controller.resume}
              >
                <Play className="size-5" />
              </CardButton>
            ) : (
              <CardButton label="Pause voice conversation" onClick={controller.pause}>
                <Pause className="size-5" />
              </CardButton>
            )}
            <CardButton label="End voice conversation" onClick={controller.exit}>
              <X className="size-5" />
            </CardButton>
          </div>
        </div>
      ) : null}
    </>,
    document.body,
  )
}
