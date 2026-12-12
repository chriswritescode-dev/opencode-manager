import { useEffect, useReducer, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { z } from 'zod'
import { Check, Eraser, Undo2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { showToast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import {
  annotationStrokesReducer,
  type AnnotationStroke,
} from './annotationStrokes'

interface InkOption {
  token: string
  label: string
  className: string
}

const INK_OPTIONS: readonly InkOption[] = [
  { token: '--color-destructive', label: 'Red', className: 'bg-destructive' },
  { token: '--color-warning', label: 'Amber', className: 'bg-warning' },
  { token: '--color-info', label: 'Blue', className: 'bg-info' },
  { token: '--color-success', label: 'Green', className: 'bg-success' },
  { token: '--color-foreground', label: 'White', className: 'bg-foreground' },
]

const STROKE_WIDTH = 0.012

function readInkColor(token: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(token).trim()
  return value || 'currentColor'
}

function drawStroke(
  context: CanvasRenderingContext2D,
  stroke: AnnotationStroke,
  width: number,
  height: number,
): void {
  const first = stroke.points[0]
  if (!first) return
  context.beginPath()
  context.strokeStyle = stroke.color
  context.fillStyle = stroke.color
  context.lineWidth = Math.max(1, stroke.width * width)
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.moveTo(first.x * width, first.y * height)
  if (stroke.points.length === 1) {
    context.arc(first.x * width, first.y * height, context.lineWidth / 2, 0, Math.PI * 2)
    context.fill()
    return
  }
  for (const point of stroke.points.slice(1)) {
    context.lineTo(point.x * width, point.y * height)
  }
  context.stroke()
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      const parsed = z.string().safeParse(reader.result)
      if (parsed.success) {
        resolve(parsed.data)
        return
      }
      reject(new Error('Unable to read annotated image'))
    }
    reader.onerror = () => reject(reader.error ?? new Error('Unable to read annotated image'))
    reader.readAsDataURL(blob)
  })
}

async function renderAnnotatedImage(
  image: HTMLImageElement,
  strokes: readonly AnnotationStroke[],
): Promise<string | null> {
  const width = image.naturalWidth || image.width
  const height = image.naturalHeight || image.height
  if (width === 0 || height === 0) return null
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return null
  context.drawImage(image, 0, 0, width, height)
  for (const stroke of strokes) drawStroke(context, stroke, width, height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) return null
  return blobToDataUrl(blob)
}

export interface ImageAnnotationCanvasProps {
  src: string
  alt: string
  onAddToPrompt: (dataUrl: string) => void
  onClose: () => void
}

export function ImageAnnotationCanvas({ src, alt, onAddToPrompt, onClose }: ImageAnnotationCanvasProps) {
  const imageRef = useRef<HTMLImageElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [strokes, dispatch] = useReducer(annotationStrokesReducer, [])
  const [current, setCurrent] = useState<AnnotationStroke | null>(null)
  const [ink, setInk] = useState<InkOption>(INK_OPTIONS[0])
  const [imageReady, setImageReady] = useState(false)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    const image = imageRef.current
    const canvas = canvasRef.current
    if (!image || !canvas) return
    const width = image.clientWidth || canvas.clientWidth
    const height = image.clientHeight || canvas.clientHeight
    if (width === 0 || height === 0) return
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return
    context.clearRect(0, 0, width, height)
    for (const stroke of strokes) drawStroke(context, stroke, width, height)
    if (current) drawStroke(context, current, width, height)
  }, [strokes, current, imageReady, src])

  const pointFromEvent = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return { x: 0, y: 0 }
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    }
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    setCurrent({
      color: readInkColor(ink.token),
      width: STROKE_WIDTH,
      points: [pointFromEvent(event)],
    })
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!current) return
    const point = pointFromEvent(event)
    setCurrent({ ...current, points: [...current.points, point] })
  }

  const finishStroke = () => {
    if (!current) return
    dispatch({ type: 'add', stroke: current })
    setCurrent(null)
  }

  const handleAddToPrompt = async () => {
    const image = imageRef.current
    if (!image || exporting) return
    setExporting(true)
    try {
      const dataUrl = await renderAnnotatedImage(image, strokes)
      if (!dataUrl) {
        showToast.error("This image can't be edited")
        return
      }
      onAddToPrompt(dataUrl)
    } catch {
      showToast.error("This image can't be edited")
    } finally {
      setExporting(false)
    }
  }

  const hasStrokes = strokes.length > 0

  return (
    <div className="flex h-full flex-col">
      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        <div className="relative inline-flex max-h-full max-w-full">
          <img
            ref={imageRef}
            src={src}
            alt={alt}
            onLoad={() => setImageReady(true)}
            className="block max-h-[60dvh] max-w-full object-contain"
          />
          <canvas
            ref={canvasRef}
            role="img"
            aria-label={`Annotate ${alt}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishStroke}
            onPointerCancel={() => setCurrent(null)}
            className="absolute inset-0 size-full touch-none cursor-crosshair"
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2 px-4 py-2 pb-safe">
        <div role="group" aria-label="Ink color" className="flex items-center gap-1">
          {INK_OPTIONS.map((option) => (
            <button
              key={option.token}
              type="button"
              aria-label={`${option.label} ink`}
              aria-pressed={ink.token === option.token}
              onClick={() => setInk(option)}
              className={cn(
                'size-11 rounded-full border-2',
                option.className,
                ink.token === option.token ? 'border-foreground' : 'border-border',
              )}
            />
          ))}
        </div>
        <Button
          type="button"
          size="icon-lg"
          variant="ghost"
          className="min-h-11 min-w-11"
          aria-label="Undo stroke"
          disabled={!hasStrokes}
          onClick={() => dispatch({ type: 'undo' })}
        >
          <Undo2 aria-hidden="true" />
        </Button>
        <Button
          type="button"
          size="icon-lg"
          variant="ghost"
          className="min-h-11 min-w-11"
          aria-label="Clear drawing"
          disabled={!hasStrokes}
          onClick={() => dispatch({ type: 'clear' })}
        >
          <Eraser aria-hidden="true" />
        </Button>
        <Button
          type="button"
          size="icon-lg"
          variant="ghost"
          className="min-h-11 min-w-11"
          aria-label="Cancel drawing"
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
        <Button
          type="button"
          className="min-h-11"
          disabled={exporting}
          onClick={() => void handleAddToPrompt()}
        >
          <Check aria-hidden="true" />
          Add to Prompt
        </Button>
      </div>
    </div>
  )
}
