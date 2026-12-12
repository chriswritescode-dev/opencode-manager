import { useEffect, useRef, type ReactNode } from 'react'
import { Bot, FileText, Sparkles, Play, type LucideIcon } from 'lucide-react'
import { SWIPE_COMMIT_DISTANCE, useTouchTapSelect } from '@/hooks/useTouchTapSelect'
import type { MatchRange } from '@/lib/fuzzyMatch'

export type SuggestionKind = 'command' | 'agent' | 'skill' | 'file'

export interface PromptSuggestion<T> {
  key: string
  value: T
  kind: SuggestionKind
  label: string
  ranges: MatchRange[]
  detail?: string
  tag?: string
}

export type PromptSuggestionsPlacement = 'overlay' | 'inline-up'

interface PromptSuggestionsProps<T> {
  isOpen: boolean
  items: PromptSuggestion<T>[]
  selectedIndex: number
  placement?: PromptSuggestionsPlacement
  onSelect: (value: T) => void
  onSwipeRight?: (value: T) => void
  onClose: () => void
}

const KIND_ICONS = new Map<SuggestionKind, LucideIcon>([
  ['agent', Bot],
  ['skill', Sparkles],
  ['file', FileText],
])

export function PromptSuggestions<T>({
  isOpen,
  items,
  selectedIndex,
  placement = 'overlay',
  onSelect,
  onSwipeRight,
  onClose,
}: PromptSuggestionsProps<T>) {
  const listRef = useRef<HTMLDivElement>(null)
  const isVisible = isOpen && items.length > 0
  const isInline = placement === 'inline-up'
  const touch = useTouchTapSelect(onSelect, { onSwipeRight })

  useEffect(() => {
    if (!isOpen) return

    const handleClickOutside = (e: MouseEvent) => {
      if (listRef.current && e.target instanceof Node && !listRef.current.contains(e.target)) {
        onClose()
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [isOpen, onClose])

  useEffect(() => {
    if (!isVisible || !listRef.current) return
    const selectedItem = listRef.current.querySelector<HTMLElement>(`[data-index="${selectedIndex}"]`)
    selectedItem?.scrollIntoView?.({ block: 'nearest' })
  }, [selectedIndex, isVisible])

  if (!isVisible) return null

  const rows = items.map((item, index) => {
    const isSelected = index === selectedIndex
    const swipeOffset = touch.swipe?.item === item.value ? touch.swipe.offset : 0
    const Icon = KIND_ICONS.get(item.kind)

    return (
      <div key={item.key} data-index={index} className={`relative overflow-hidden ${isInline ? 'rounded-lg' : ''}`}>
        {swipeOffset > 0 && (
          <div className={`absolute inset-0 flex items-center gap-2 pl-4 text-xs font-bold tracking-widest ${swipeOffset >= SWIPE_COMMIT_DISTANCE ? 'bg-success text-success-foreground' : 'bg-success/40 text-foreground'}`}>
            <Play className="w-4 h-4" />
            RUN
          </div>
        )}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onTouchStart={(e) => touch.onTouchStart(e, item.value)}
          onTouchMove={(e) => touch.onTouchMove(e, item.value)}
          onTouchEnd={(e) => touch.onTouchEnd(e, item.value)}
          onClick={() => touch.onClick(item.value)}
          style={swipeOffset > 0 ? { transform: `translateX(${swipeOffset}px)` } : undefined}
          className={`relative w-full text-left flex gap-2 touch-pan-y select-none ${
            isInline ? 'min-h-11 px-3 py-2 items-center gap-3 rounded-lg' : 'px-3 py-2 items-start'
          } ${
            isSelected
              ? isInline ? 'bg-primary/15 text-foreground' : 'bg-primary text-primary-foreground'
              : 'hover:bg-muted text-foreground'
          }`}
        >
          {Icon && (
            <span className={isInline
              ? `grid place-items-center w-8 h-8 flex-shrink-0 rounded-lg border ${isSelected ? 'bg-primary text-primary-foreground border-primary' : 'bg-muted border-border text-muted-foreground'}`
              : 'mt-0.5 flex-shrink-0 opacity-80'}
            >
              <Icon className="w-4 h-4" />
            </span>
          )}
          <span className="flex-1 min-w-0">
            <span className={`block font-mono font-medium truncate ${isInline ? 'text-base' : 'text-sm'}`}>
              {renderHighlighted(item.label, item.ranges)}
            </span>
            {item.detail && (
              <span className="block text-xs opacity-70 mt-0.5 truncate">
                {item.detail}
              </span>
            )}
          </span>
          {item.tag && (
            <span className="flex-shrink-0 text-2xs font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded border border-border opacity-80">
              {item.tag}
            </span>
          )}
        </button>
      </div>
    )
  })

  if (isInline) {
    return (
      <div
        ref={listRef}
        data-testid="prompt-suggestions"
        data-placement="inline-up"
        className="max-h-56 overflow-y-auto overscroll-contain rounded-xl border border-border bg-background"
      >
        <div className="flex flex-col gap-0.5 p-1">
          {rows.slice().reverse()}
        </div>
      </div>
    )
  }

  return (
    <div
      ref={listRef}
      data-testid="prompt-suggestions"
      data-placement="overlay"
      className="absolute bottom-full left-0 right-0 mb-2 z-50 bg-background border border-border rounded-lg shadow-xl max-h-48 md:max-h-[40vh] lg:max-h-[50vh] overflow-y-auto"
    >
      {rows}
    </div>
  )
}

function renderHighlighted(label: string, ranges: MatchRange[]): ReactNode {
  if (ranges.length === 0) return label
  const parts: ReactNode[] = []
  let cursor = 0
  for (const [start, end] of ranges) {
    if (start > cursor) parts.push(label.slice(cursor, start))
    parts.push(
      <span key={start} className="font-bold underline decoration-2 underline-offset-2">
        {label.slice(start, end)}
      </span>,
    )
    cursor = end
  }
  if (cursor < label.length) parts.push(label.slice(cursor))
  return parts
}
