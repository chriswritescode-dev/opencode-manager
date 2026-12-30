import { z } from 'zod'
import type { ActiveSpeechHighlight } from '@/contexts/tts-context'
import { normalizeSpeechWhitespace } from './speechSentences'

const EXCLUDE_SELECTOR = [
  'button',
  'script',
  'style',
  'svg',
  '[aria-hidden="true"]',
  '[hidden]',
  '[data-tts-chrome]',
  '[data-tts-exclude]',
].join(', ')

const READABLE_BLOCK_SELECTOR = 'h1, h2, h3, h4, h5, h6, p, li, blockquote, tr, dt, dd, label, [role="heading"]'

let activeBlock: HTMLElement | null = null

function getHighlightRegistry(): HighlightRegistry | null {
  const cssGlobal = 'CSS' in globalThis ? globalThis.CSS : undefined
  if (!cssGlobal || !('highlights' in cssGlobal)) return null
  return cssGlobal.highlights ?? null
}

function createHighlight(range: Range): Highlight | null {
  if (!('Highlight' in globalThis)) return null
  if (!z.function().safeParse(globalThis.Highlight).success) return null
  return new globalThis.Highlight(range)
}

function escapeAttributeValue(value: string): string {
  if ('CSS' in globalThis && z.function().safeParse(globalThis.CSS.escape).success) {
    return globalThis.CSS.escape(value)
  }
  return value.replace(/["\\]/g, '\\$&')
}

function isTextExcluded(textNode: Text, element: HTMLElement): boolean {
  let current: Element | null = textNode.parentElement
  while (current) {
    if (current.matches(EXCLUDE_SELECTOR)) return true
    if (current.tagName === 'PRE' && !(element.tagName === 'PRE' && current === element)) return true
    if (current === element) break
    current = current.parentElement
  }
  return false
}

interface NormalizedText {
  text: string
  charMap: Array<{ node: Text; offset: number }>
}

function buildNormalizedText(element: HTMLElement): NormalizedText {
  const charMap: Array<{ node: Text; offset: number }> = []
  let text = ''
  let pendingSpace: { node: Text; offset: number } | null = null
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let current = walker.nextNode()
  while (current) {
    if (current instanceof Text && !isTextExcluded(current, element)) {
      const textNode = current
      for (let offset = 0; offset < textNode.data.length; offset += 1) {
        const char = textNode.data[offset]!
        if (/\s/.test(char)) {
          if (text.length > 0 && pendingSpace === null) pendingSpace = { node: textNode, offset }
        } else {
          if (pendingSpace) {
            text += ' '
            charMap.push(pendingSpace)
            pendingSpace = null
          }
          text += char
          charMap.push({ node: textNode, offset })
        }
      }
    }
    current = walker.nextNode()
  }
  return { text, charMap }
}

function findOccurrenceIndex(haystack: string, needle: string, occurrence: number): number {
  if (!needle) return -1
  let from = 0
  for (let count = 0; ; count += 1) {
    const index = haystack.indexOf(needle, from)
    if (index === -1) return -1
    if (count === occurrence) return index
    from = index + needle.length
  }
}

function findCandidateMatch(
  element: HTMLElement,
  normalized: string,
  target: string,
  occurrence: number,
): { index: number; length: number } | null {
  const exact = findOccurrenceIndex(normalized, target, occurrence)
  if (exact !== -1) return { index: exact, length: target.length }
  const lowerNormalized = normalized.toLowerCase()
  const lowerTarget = target.toLowerCase()
  const insensitive = findOccurrenceIndex(lowerNormalized, lowerTarget, occurrence)
  if (insensitive !== -1) return { index: insensitive, length: target.length }

  if (element.tagName !== 'TR' && !target.includes('; ')) return null

  const variants: string[] = []
  const spaced = target.replace(/; /g, ' ')
  if (spaced !== target) variants.push(spaced)
  const squeezed = target.replace(/; /g, '')
  if (squeezed !== target) variants.push(squeezed)
  for (const segment of target.split('; ').map((part) => part.trim()).filter((part) => part.length > 0)) {
    if (segment !== target && !variants.includes(segment)) variants.push(segment)
  }

  for (const variant of variants) {
    const match = findOccurrenceIndex(normalized, variant, occurrence)
    if (match !== -1) return { index: match, length: variant.length }
    const insensitiveVariant = findOccurrenceIndex(lowerNormalized, variant.toLowerCase(), occurrence)
    if (insensitiveVariant !== -1) return { index: insensitiveVariant, length: variant.length }
  }
  return null
}

export function findSentenceRange(element: HTMLElement, sentence: string, occurrence = 0): Range | null {
  const target = normalizeSpeechWhitespace(sentence)
  if (!target) return null
  const { text, charMap } = buildNormalizedText(element)
  const match = findCandidateMatch(element, text, target, occurrence)
  if (!match) return null
  const start = charMap[match.index]
  const end = charMap[match.index + match.length - 1]
  if (!start || !end) return null
  const ownerDocument = start.node.ownerDocument ?? document
  const range = ownerDocument.createRange()
  range.setStart(start.node, start.offset)
  range.setEnd(end.node, end.offset + 1)
  return range
}

function isReadableBlockExcluded(element: Element, boundary: HTMLElement): boolean {
  let current: Element | null = element
  while (current) {
    if (current.matches(EXCLUDE_SELECTOR)) return true
    if (current.tagName === 'PRE') return true
    if (current instanceof HTMLElement) {
      if (current.hidden) return true
      if (current.style.display === 'none' || current.style.visibility === 'hidden') return true
    }
    if (current === boundary) break
    current = current.parentElement
  }
  return false
}

function collectReadableBlocks(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(READABLE_BLOCK_SELECTOR))
  const blocks = candidates.filter((candidate) => {
    if (isReadableBlockExcluded(candidate, container)) return false
    const nested = Array.from(candidate.querySelectorAll<HTMLElement>(READABLE_BLOCK_SELECTOR))
    return !nested.some((child) => !isReadableBlockExcluded(child, container))
  })
  return blocks.length > 0 ? blocks : [container]
}

function findScrollContainerFor(element: HTMLElement, preferred?: HTMLElement | null): HTMLElement | null {
  if (preferred && preferred.isConnected) return preferred
  let current = element.parentElement
  while (current) {
    const style = window.getComputedStyle(current)
    if (
      (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
      current.scrollHeight > current.clientHeight
    ) {
      return current
    }
    current = current.parentElement
  }
  return null
}

function scrollIntoViewIfNeeded(
  element: HTMLElement,
  range: Range | null,
  preferredContainer?: HTMLElement | null,
): void {
  let rect: DOMRect | null = null
  if (range && z.function().safeParse(range.getBoundingClientRect).success) {
    const rangeRect = range.getBoundingClientRect()
    if (rangeRect.height > 0) rect = rangeRect
  }
  if (!rect) rect = element.getBoundingClientRect()
  if (!rect || rect.height <= 0) return

  const scrollContainer = findScrollContainerFor(element, preferredContainer)
  if (!scrollContainer) return
  const containerRect = scrollContainer.getBoundingClientRect()
  if (containerRect.height <= 20) return

  const safeTop = containerRect.top + 48
  const safeBottom = containerRect.bottom - 96
  if (rect.top >= safeTop && rect.bottom <= safeBottom) return

  const maxScroll = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight)
  const targetScrollTop = Math.max(
    0,
    Math.min(
      maxScroll,
      scrollContainer.scrollTop + (rect.top - containerRect.top) - containerRect.height * 0.32,
    ),
  )
  if (z.function().safeParse(scrollContainer.scrollTo).success) {
    scrollContainer.scrollTo({ top: targetScrollTop, behavior: 'smooth' })
  } else {
    scrollContainer.scrollTop = targetScrollTop
  }
}

export function clearSpeechHighlight(): void {
  if (activeBlock) {
    activeBlock.removeAttribute('data-tts-active-block')
    activeBlock.removeAttribute('data-tts-active-sentence')
    activeBlock = null
  }
  const registry = getHighlightRegistry()
  if (registry && z.function().safeParse(registry.delete).success) {
    registry.delete('tts-sentence')
  }
}

export function applySpeechHighlight(highlight: ActiveSpeechHighlight | null): void {
  clearSpeechHighlight()
  if (!highlight) return

  const storedElement = highlight.target?.element
  let element = storedElement && storedElement.isConnected ? storedElement : null
  const matchText = highlight.target?.matchText ?? highlight.sentence
  const occurrence = highlight.target?.occurrenceInElement ?? 0

  if (!element && highlight.sourceId && 'document' in globalThis) {
    const escaped = escapeAttributeValue(highlight.sourceId)
    const messageContainer = document.querySelector<HTMLElement>(`[data-message-id="${escaped}"]`)
    const container =
      messageContainer?.querySelector<HTMLElement>('[data-speech-role="assistant"]') ?? messageContainer
    if (container) {
      const blocks = collectReadableBlocks(container)
      element =
        blocks.find(
          (block) =>
            findSentenceRange(block, highlight.sentence, occurrence) !== null ||
            findSentenceRange(block, matchText, occurrence) !== null,
        ) ?? null
      if (!element && findSentenceRange(container, highlight.sentence, occurrence)) element = container
    }
  }

  if (!element) return

  const range =
    findSentenceRange(element, matchText, occurrence) ??
    findSentenceRange(element, highlight.sentence, occurrence)
  const registry = getHighlightRegistry()
  if (range && registry && z.function().safeParse(registry.set).success) {
    const cssHighlight = createHighlight(range)
    if (cssHighlight) registry.set('tts-sentence', cssHighlight)
  }

  element.setAttribute('data-tts-active-block', 'true')
  element.setAttribute('data-tts-active-sentence', matchText)
  activeBlock = element

  scrollIntoViewIfNeeded(element, range, highlight.target?.scrollContainer)
}
