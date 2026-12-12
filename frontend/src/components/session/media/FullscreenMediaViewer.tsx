import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Download, Pencil, Share2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { saveFileFromUrl } from '@/lib/download'
import { showToast } from '@/lib/toast'
import { randomId } from '@/lib/utils'
import { useComposerDraftStore } from '@/stores/composerDraftStore'
import type { ImageAttachment } from '@/api/types'
import type { SessionMediaItem } from './sessionMediaIndex'
import { ImageAnnotationCanvas } from './ImageAnnotationCanvas'

const SWIPE_COMMIT_PX = 60
const DOUBLE_TAP_MS = 300
const MAX_SCALE = 4

interface Point {
  x: number
  y: number
}

type Gesture =
  | { mode: 'swipe', startX: number, startY: number }
  | { mode: 'pan', startX: number, startY: number, startOffset: Point }
  | { mode: 'pinch', startDistance: number, startScale: number }

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value))
}

export interface FullscreenMediaViewerProps {
  open: boolean
  items: readonly SessionMediaItem[]
  initialIndex: number
  sessionId: string
  onClose: () => void
  onAddedToPrompt?: () => void
}

export function FullscreenMediaViewer({
  open,
  items,
  initialIndex,
  sessionId,
  onClose,
  onAddedToPrompt,
}: FullscreenMediaViewerProps) {
  const [index, setIndex] = useState(initialIndex)
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 })
  const [drawing, setDrawing] = useState(false)
  const pointers = useRef(new Map<number, Point>())
  const gesture = useRef<Gesture | null>(null)
  const lastTap = useRef<number | null>(null)
  const enqueueAttachment = useComposerDraftStore((state) => state.enqueueAttachment)

  const item = items[index]

  useEffect(() => {
    setIndex(initialIndex)
    setScale(1)
    setOffset({ x: 0, y: 0 })
    setDrawing(false)
    pointers.current.clear()
    gesture.current = null
    lastTap.current = null
  }, [open, initialIndex])

  if (!open || !item) return null

  const goTo = (delta: number) => {
    const next = clamp(index + delta, 0, items.length - 1)
    setIndex(next)
    setScale(1)
    setOffset({ x: 0, y: 0 })
    setDrawing(false)
  }

  const pointerPoint = (event: ReactPointerEvent<HTMLDivElement>): Point => ({
    x: event.clientX,
    y: event.clientY,
  })

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drawing) return
    if (event.pointerType === 'mouse' && event.button !== 0) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    pointers.current.set(event.pointerId, pointerPoint(event))
    if (pointers.current.size === 2) {
      const [first, second] = [...pointers.current.values()]
      gesture.current = {
        mode: 'pinch',
        startDistance: distance(first, second),
        startScale: scale,
      }
      return
    }
    if (pointers.current.size === 1) {
      gesture.current = scale > 1
        ? { mode: 'pan', startX: event.clientX, startY: event.clientY, startOffset: offset }
        : { mode: 'swipe', startX: event.clientX, startY: event.clientY }
    }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return
    pointers.current.set(event.pointerId, pointerPoint(event))
    const active = gesture.current
    if (!active) return
    if (active.mode === 'pinch' && pointers.current.size >= 2) {
      const [first, second] = [...pointers.current.values()]
      if (active.startDistance === 0) return
      const next = clamp((distance(first, second) / active.startDistance) * active.startScale, 1, MAX_SCALE)
      setScale(next)
      if (next === 1) setOffset({ x: 0, y: 0 })
      return
    }
    if (active.mode === 'pan') {
      setOffset({
        x: active.startOffset.x + event.clientX - active.startX,
        y: active.startOffset.y + event.clientY - active.startY,
      })
    }
  }

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = pointers.current.get(event.pointerId)
    pointers.current.delete(event.pointerId)
    const active = gesture.current
    if (!start || !active) {
      if (pointers.current.size === 0) gesture.current = null
      return
    }
    const isTap = active.mode !== 'pinch'
      && Math.abs(event.clientX - active.startX) < 10
      && Math.abs(event.clientY - active.startY) < 10
    if (isTap) {
      const now = Date.now()
      if (lastTap.current !== null && now - lastTap.current < DOUBLE_TAP_MS) {
        lastTap.current = null
        if (scale > 1) {
          setScale(1)
          setOffset({ x: 0, y: 0 })
        } else {
          setScale(2)
        }
      } else {
        lastTap.current = now
      }
    } else if (active.mode === 'swipe') {
      const deltaX = event.clientX - active.startX
      const deltaY = event.clientY - active.startY
      if (Math.abs(deltaX) >= SWIPE_COMMIT_PX && Math.abs(deltaX) > Math.abs(deltaY)) {
        goTo(deltaX < 0 ? 1 : -1)
      }
    }
    if (active.mode === 'pinch') {
      if (scale <= 1) setOffset({ x: 0, y: 0 })
    }
    if (pointers.current.size === 0) {
      gesture.current = null
      return
    }
    const remaining = [...pointers.current.entries()][0]
    if (remaining) {
      gesture.current = {
        mode: 'pan',
        startX: remaining[1].x,
        startY: remaining[1].y,
        startOffset: offset,
      }
    }
  }

  const canShare = 'share' in navigator

  const handleShare = async () => {
    if (!canShare) return
    try {
      await navigator.share({ title: item.name, url: item.src })
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        showToast.error('Failed to share media')
      }
    }
  }

  const handleAddToPrompt = (dataUrl: string) => {
    const attachment: ImageAttachment = {
      id: randomId(),
      filename: 'annotated-image.png',
      mime: 'image/png',
      dataUrl,
    }
    enqueueAttachment(sessionId, attachment)
    setDrawing(false)
    onClose()
    onAddedToPrompt?.()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent fullscreen className="z-[300] flex flex-col bg-background">
        <div className="flex items-center gap-2 border-b border-border px-2 pt-safe">
          <Button
            type="button"
            size="icon-lg"
            variant="ghost"
            className="min-h-11 min-w-11"
            aria-label="Close viewer"
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </Button>
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate text-sm font-medium text-foreground">{item.name}</DialogTitle>
            <p className="text-xs text-muted-foreground">{index + 1} of {items.length}</p>
          </div>
          {item.kind === 'image' && (
            <Button
              type="button"
              size="icon-lg"
              variant={drawing ? 'secondary' : 'ghost'}
              className="min-h-11 min-w-11"
              aria-label="Draw on image"
              aria-pressed={drawing}
              onClick={() => setDrawing((current) => !current)}
            >
              <Pencil aria-hidden="true" />
            </Button>
          )}
          <Button
            type="button"
            size="icon-lg"
            variant="ghost"
            className="min-h-11 min-w-11"
            aria-label="Download media"
            onClick={() => void saveFileFromUrl(item.src, item.name)}
          >
            <Download aria-hidden="true" />
          </Button>
          {canShare && (
            <Button
              type="button"
              size="icon-lg"
              variant="ghost"
              className="min-h-11 min-w-11"
              aria-label="Share media"
              onClick={() => void handleShare()}
            >
              <Share2 aria-hidden="true" />
            </Button>
          )}
        </div>
        <div className="relative min-h-0 flex-1 overflow-hidden pb-safe">
          {drawing && item.kind === 'image' ? (
            <ImageAnnotationCanvas
              src={item.src}
              alt={item.name}
              onAddToPrompt={handleAddToPrompt}
              onClose={() => setDrawing(false)}
            />
          ) : (
            <div
              role="group"
              aria-label="Media viewer"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={(event) => {
                pointers.current.delete(event.pointerId)
                if (pointers.current.size === 0) gesture.current = null
              }}
              className="flex size-full touch-none select-none items-center justify-center overflow-hidden"
            >
              {item.kind === 'image' && (
                <img
                  src={item.src}
                  alt={item.name}
                  draggable={false}
                  style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
                  className="max-h-full max-w-full object-contain transition-transform duration-100"
                />
              )}
              {item.kind === 'video' && (
                <video src={item.src} controls playsInline className="max-h-full max-w-full" />
              )}
              {item.kind === 'audio' && (
                <audio src={item.src} controls className="w-[90%] max-w-md" />
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
