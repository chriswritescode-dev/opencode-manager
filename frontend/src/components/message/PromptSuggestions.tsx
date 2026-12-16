import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Bot, ChevronDown, ChevronUp, FileText, Sparkles, Play, type LucideIcon } from 'lucide-react'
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
const SCROLL_EDGE_EPSILON_PX = 1

interface ScrollOverflow {
  above: boolean
  below: boolean
}

function measureScrollOverflow(list: HTMLDivElement): ScrollOverflow {
  return {
    above: list.scrollTop > SCROLL_EDGE_EPSILON_PX,
    below: list.scrollHeight - list.scrollTop - list.clientHeight > SCROLL_EDGE_EPSILON_PX,
  }
}

export function PromptSuggestions<T>({
  isOpen,
  items,
  selectedIndex,
  placement = 'overlay',
  onSelect,
  onSwipeRight,
  onClose,
}: PromptSuggestionsProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const isVisible = isOpen && items.length > 0
  const isInline = placement === 'inline-up'
  const itemCount = items.length
  const itemsSignature = items.map((item) => item.key).join('\0')
  const [overflow, setOverflow] = useState<ScrollOverflow>({ above: false, below: false })
  const touch = useTouchTapSelect(onSelect, { onSwipeRight })

  const syncOverflow = useCallback(() => {
    if (!isVisible || !isInline) {
      setOverflow((prev) => (prev.above || prev.below ? { above: false, below: false } : prev))
      return
    }
    const list = listRef.current
    if (!list) return
    const next = measureScrollOverflow(list)
    setOverflow((prev) => (prev.above === next.above && prev.below === next.below ? prev : next))
  }, [isVisible, isInline])

  useEffect(() => {
    if (!isOpen) return

    const handleClickOutside = (e: MouseEvent) => {
      const root = containerRef.current ?? listRef.current
      if (root && e.target instanceof Node && !root.contains(e.target)) {
        onClose()
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [isOpen, onClose])

  useLayoutEffect(() => {
    if (!isVisible || !listRef.current) {
      syncOverflow()
      return
    }
    const list = listRef.current
    const clampedIndex = Math.max(0, Math.min(selectedIndex, itemCount - 1))
    if (clampedIndex === 0) {
      list.scrollTop = isInline ? Math.max(0, list.scrollHeight - list.clientHeight) : 0
    } else {
      const selectedItem = list.querySelector<HTMLElement>(`[data-index="${clampedIndex}"]`)
      if (selectedItem) {
        const itemRect = selectedItem.getBoundingClientRect()
        const listRect = list.getBoundingClientRect()
        if (listRect.height > 0 && itemRect.height > 0) {
          if (itemRect.top < listRect.top) {
            list.scrollTop = Math.max(0, list.scrollTop + itemRect.top - listRect.top)
          } else if (itemRect.bottom > listRect.bottom) {
            list.scrollTop += itemRect.bottom - listRect.bottom
          }
        }
      }
    }
    syncOverflow()
  }, [isVisible, isInline, selectedIndex, itemCount, itemsSignature, syncOverflow])

  useEffect(() => {
    if (!isVisible || !isInline || !('ResizeObserver' in globalThis)) return
    const list = listRef.current
    if (!list) return
    const observer = new ResizeObserver(() => syncOverflow())
    observer.observe(list)
    if (list.firstElementChild) observer.observe(list.firstElementChild)
    return () => observer.disconnect()
  }, [isVisible, isInline, syncOverflow])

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
    const hasOverflow = overflow.above || overflow.below
    return (
      <div
        ref={containerRef}
        data-testid="prompt-suggestions"
        data-placement="inline-up"
        className="overflow-hidden rounded-xl border border-border bg-background"
      >
        {hasOverflow && (
          <div
            data-testid="prompt-suggestions-overflow"
            className="flex items-center justify-between border-b border-border/60 bg-muted/30 px-3 py-1 text-2xs font-medium text-muted-foreground select-none"
          >
            <span>{items.length} matches</span>
            <span className="inline-flex items-center gap-1">
              {overflow.above && <ChevronUp className="w-3 h-3" aria-hidden="true" />}
              {!overflow.above && overflow.below && <ChevronDown className="w-3 h-3" aria-hidden="true" />}
              {overflow.above && overflow.below
                ? 'Scroll for more'
                : overflow.above
                  ? 'More above'
                  : 'Best match below'}
            </span>
          </div>
        )}
        <div className="relative">
          <div
            ref={listRef}
            data-testid="prompt-suggestions-list"
            onScroll={syncOverflow}
            className="max-h-56 overflow-y-auto overscroll-contain"
          >
            <div className="flex flex-col gap-0.5 p-1">
              {rows.slice().reverse()}
            </div>
          </div>
          {overflow.above && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-4 bg-gradient-to-b from-background to-transparent"
            />
          )}
          {overflow.below && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-4 bg-gradient-to-t from-background to-transparent"
            />
          )}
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
