import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { installElementScrollMetrics } from '@/test/browserFakes'
import { PromptSuggestions, type PromptSuggestion } from './PromptSuggestions'

const items: PromptSuggestion<string>[] = [
  { key: 'review', value: 'review', kind: 'command', label: '/review', ranges: [[1, 4]], detail: 'Review changes' },
  { key: 'redo', value: 'redo', kind: 'command', label: '/redo', ranges: [[1, 3]], tag: 'recent' },
]

type SuggestionProps = Partial<Parameters<typeof PromptSuggestions<string>>[0]>

const renderList = (props: SuggestionProps = {}) => {
  const handlers = { onSelect: vi.fn(), onSwipeRight: vi.fn(), onClose: vi.fn() }
  const resolveProps = (overrides: SuggestionProps = {}) => ({
    isOpen: true,
    items,
    selectedIndex: 0,
    placement: 'inline-up' as const,
    ...handlers,
    ...props,
    ...overrides,
  })
  const view = render(<PromptSuggestions<string> {...resolveProps()} />)
  return {
    ...handlers,
    rerender: (overrides: SuggestionProps = {}) => {
      view.rerender(<PromptSuggestions<string> {...resolveProps(overrides)} />)
    },
  }
}

const rowButton = (label: string) => screen.getAllByRole('button').find((button) => button.textContent?.startsWith(label))!

describe('PromptSuggestions', () => {
  it('places the best match nearest the composer in the inline list', () => {
    renderList()

    const rows = screen.getAllByRole('button').map((button) => button.textContent)
    expect(rows[rows.length - 1]).toContain('/review')
    expect(screen.getByTestId('prompt-suggestions')).toHaveAttribute('data-placement', 'inline-up')
  })

  it('keeps best-first order in the desktop overlay', () => {
    renderList({ placement: 'overlay' })

    expect(screen.getAllByRole('button')[0]).toHaveTextContent('/review')
    expect(screen.getByTestId('prompt-suggestions')).toHaveAttribute('data-placement', 'overlay')
  })

  it('highlights matched characters', () => {
    renderList()

    expect(screen.getByText('rev')).toHaveClass('underline')
  })

  it('selects a row on tap', () => {
    const handlers = renderList()
    const row = rowButton('/redo')

    fireEvent.touchStart(row, { touches: [{ clientX: 10, clientY: 10 }] })
    fireEvent.touchEnd(row, { changedTouches: [{ clientX: 10, clientY: 10 }] })

    expect(handlers.onSelect).toHaveBeenCalledWith('redo')
    expect(handlers.onSwipeRight).not.toHaveBeenCalled()
  })

  it('runs a row on a long enough right swipe', () => {
    const handlers = renderList()
    const row = rowButton('/review')

    fireEvent.touchStart(row, { touches: [{ clientX: 10, clientY: 10 }] })
    fireEvent.touchMove(row, { touches: [{ clientX: 130, clientY: 12 }] })
    fireEvent.touchEnd(row, { changedTouches: [{ clientX: 130, clientY: 12 }] })

    expect(handlers.onSwipeRight).toHaveBeenCalledWith('review')
    expect(handlers.onSelect).not.toHaveBeenCalled()
  })

  it('ignores a short swipe', () => {
    const handlers = renderList()
    const row = rowButton('/review')

    fireEvent.touchStart(row, { touches: [{ clientX: 10, clientY: 10 }] })
    fireEvent.touchMove(row, { touches: [{ clientX: 50, clientY: 10 }] })
    fireEvent.touchEnd(row, { changedTouches: [{ clientX: 50, clientY: 10 }] })

    expect(handlers.onSwipeRight).not.toHaveBeenCalled()
    expect(handlers.onSelect).not.toHaveBeenCalled()
  })

  it('omits the icon for commands but keeps it for other kinds', () => {
    renderList({
      items: [
        { key: 'review', value: 'review', kind: 'command', label: '/review', ranges: [] },
        { key: 'build', value: 'build', kind: 'agent', label: '@build', ranges: [] },
      ],
    })

    expect(rowButton('/review').querySelector('svg')).toBeNull()
    expect(rowButton('@build').querySelector('svg')).not.toBeNull()
  })

  it('renders nothing without items', () => {
    renderList({ items: [] })

    expect(screen.queryByTestId('prompt-suggestions')).not.toBeInTheDocument()
  })

  it('pins the best match to the bottom of inline-up and re-pins when items change', () => {
    const scroll = installElementScrollMetrics({ scrollHeight: 500, clientHeight: 200 })
    const { rerender } = renderList()
    const list = screen.getByTestId('prompt-suggestions-list')

    expect(scroll.getScrollTop(list)).toBe(300)

    scroll.setMetrics({ scrollHeight: 700 })
    rerender({
      items: [
        ...items,
        { key: 'build', value: 'build', kind: 'agent', label: '@build', ranges: [] },
      ],
    })

    expect(scroll.getScrollTop(list)).toBe(500)
  })

  it('preserves manual scroll position on rerender when item keys are unchanged', () => {
    const scroll = installElementScrollMetrics({ scrollHeight: 500, clientHeight: 200 })
    const { rerender } = renderList()
    const list = screen.getByTestId('prompt-suggestions-list')

    scroll.setScrollTop(list, 80)
    fireEvent.scroll(list)

    rerender({ items: items.map((item) => ({ ...item })) })

    expect(scroll.getScrollTop(list)).toBe(80)
  })

  it('resets overlay scrollTop when items change while the best match stays selected', () => {
    const scroll = installElementScrollMetrics({ scrollHeight: 500, clientHeight: 200 })
    const { rerender } = renderList({ placement: 'overlay' })
    const list = screen.getByTestId('prompt-suggestions')

    scroll.setScrollTop(list, 200)
    rerender({
      items: [
        ...items,
        { key: 'build', value: 'build', kind: 'agent', label: '@build', ranges: [] },
      ],
    })

    expect(scroll.getScrollTop(list)).toBe(0)
  })

  it('scrolls an out-of-view selected row into view using its bounding rect', () => {
    const scroll = installElementScrollMetrics({ scrollHeight: 800, clientHeight: 200 })
    const { rerender } = renderList()
    const list = screen.getByTestId('prompt-suggestions-list')
    list.getBoundingClientRect = () => new DOMRect(0, 100, 300, 200)
    const selectedRow = list.querySelector('[data-index="1"]')
    if (!(selectedRow instanceof HTMLElement)) throw new Error('selected row is missing')
    selectedRow.getBoundingClientRect = () => new DOMRect(0, 320, 300, 60)
    scroll.setScrollTop(list, 50)

    rerender({ selectedIndex: 1 })

    expect(scroll.getScrollTop(list)).toBe(130)
  })

  it('shows overflow cues for inline-up and hides them when items fit', () => {
    const scroll = installElementScrollMetrics({ scrollHeight: 500, clientHeight: 200 })
    const { rerender } = renderList()
    const list = screen.getByTestId('prompt-suggestions-list')

    expect(screen.getByTestId('prompt-suggestions-overflow')).toHaveTextContent('2 matches')
    expect(screen.getByTestId('prompt-suggestions-overflow')).toHaveTextContent('More above')

    scroll.setScrollTop(list, 0)
    fireEvent.scroll(list)

    expect(screen.getByTestId('prompt-suggestions-overflow')).toHaveTextContent('Best match below')

    scroll.setMetrics({ scrollHeight: 150, clientHeight: 200 })
    rerender({ items: [items[0]] })

    expect(screen.queryByTestId('prompt-suggestions-overflow')).not.toBeInTheDocument()
  })
})
