import { sanitizeForTTS } from '@/lib/utils'
import type { SpeechSentenceTarget, SpeechSurfaceMode } from '@/contexts/tts-context'
import { normalizeSpeechWhitespace, splitIntoSentences } from './speechSentences'

export type { SpeechSurfaceMode }

export interface ExtractVisibleSpeechOptions {
  mode?: SpeechSurfaceMode
  sourceId?: string
  scrollContainer?: HTMLElement | null
  bottomInset?: number
}

const EXCLUDE_SELECTOR = [
  '[data-tts-chrome]',
  '[data-tts-exclude]',
  '[aria-hidden="true"]',
  '[hidden]',
  '.sr-only',
  'script',
  'style',
  'svg',
  'noscript',
  'template',
  'button',
  'nav',
  'input',
  'textarea',
  'select',
  '[role="tablist"]',
  '[role="menu"]',
  '[role="listbox"]',
].join(', ')

const READABLE_BLOCK_SELECTOR = 'h1, h2, h3, h4, h5, h6, p, li, blockquote, tr, dt, dd'
const OVERLAY_BLOCK_SELECTOR = 'h1, h2, h3, h4, h5, h6, p, li, blockquote, tr, dt, dd, label, [role="heading"]'

interface BlockEntry {
  element: HTMLElement
  sourceId?: string
  containerKey?: number
}

function isExcluded(element: Element, boundary: HTMLElement, allowSelfPre = false): boolean {
  let current: Element | null = element
  while (current) {
    if (current.matches(EXCLUDE_SELECTOR)) return true
    if (current.tagName === 'PRE' && !(allowSelfPre && current === element)) return true
    if (current instanceof HTMLElement) {
      if (current.hidden) return true
      if (current.style.display === 'none' || current.style.visibility === 'hidden') return true
    }
    if (current === boundary) break
    current = current.parentElement
  }
  return false
}

function findScrollContainer(root: HTMLElement, provided?: HTMLElement | null): HTMLElement {
  if (provided) return provided
  const candidates = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))]
  for (const candidate of candidates) {
    const style = window.getComputedStyle(candidate)
    const scrollable = style.overflowY === 'auto' || style.overflowY === 'scroll'
    if (scrollable && candidate.scrollHeight > candidate.clientHeight) return candidate
  }
  return root
}

function containsReadableBlock(element: HTMLElement, selector: string, root: HTMLElement): boolean {
  const nested = Array.from(element.querySelectorAll<HTMLElement>(selector))
  return nested.some((child) => !isExcluded(child, root))
}

function collectVisibleTextNodes(element: HTMLElement): Text[] {
  const nodes: Text[] = []
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let current = walker.nextNode()
  while (current) {
    if (current instanceof Text) {
      const parent = current.parentElement
      if (parent && !isExcluded(parent, element)) nodes.push(current)
    }
    current = walker.nextNode()
  }
  return nodes
}

function collectVisibleText(element: HTMLElement): string {
  return collectVisibleTextNodes(element)
    .map((node) => node.data)
    .join('')
}

function collectRowText(row: HTMLElement, root: HTMLElement): string {
  const cells = Array.from(row.children).filter(
    (child): child is HTMLElement =>
      child instanceof HTMLElement && (child.tagName === 'TD' || child.tagName === 'TH'),
  )
  return cells
    .map((cell) => {
      if (isExcluded(cell, root)) return ''
      return normalizeSpeechWhitespace(collectVisibleText(cell))
    })
    .filter((text) => text.length > 0)
    .join('; ')
}

function collectMessageBlocks(
  container: HTMLElement,
  root: HTMLElement,
  sourceId: string | undefined,
  containerKey: number,
): BlockEntry[] {
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(READABLE_BLOCK_SELECTOR))
  const blocks = candidates.filter((candidate) => {
    if (isExcluded(candidate, root)) return false
    if (containsReadableBlock(candidate, READABLE_BLOCK_SELECTOR, root)) return false
    return true
  })
  if (blocks.length > 0) {
    return blocks.map((element) => ({ element, sourceId, containerKey }))
  }
  return [{ element: container, sourceId, containerKey }]
}

function collectOverlayBlocks(root: HTMLElement, sourceId?: string): BlockEntry[] {
  const candidates = Array.from(root.querySelectorAll<HTMLElement>(OVERLAY_BLOCK_SELECTOR))
  const blocks = candidates.filter((candidate) => {
    if (isExcluded(candidate, root)) return false
    if (containsReadableBlock(candidate, OVERLAY_BLOCK_SELECTOR, root)) return false
    return true
  })
  return blocks.map((element) => ({
    element,
    sourceId: element.closest<HTMLElement>('[data-message-id]')?.dataset.messageId ?? sourceId,
  }))
}

function sliceToViewport(
  blocks: BlockEntry[],
  scrollContainer: HTMLElement,
  mode: SpeechSurfaceMode,
  bottomInset: number,
): BlockEntry[] {
  if (blocks.length === 0) return blocks
  const containerRect = scrollContainer.getBoundingClientRect()
  const visibleBottom = containerRect.bottom - bottomInset
  const hasVisibleArea = containerRect.height > 10 && visibleBottom > containerRect.top
  if (!hasVisibleArea) return blocks

  const rects = blocks.map((block) => block.element.getBoundingClientRect())
  if (!rects.some((rect) => rect.height > 0)) return blocks

  const threshold = containerRect.top + 4
  const firstVisibleIndex = rects.findIndex((rect) => rect.height > 0 && rect.bottom > threshold)
  if (firstVisibleIndex === -1) {
    if (mode === 'overlay') return blocks
    const lastContainerKey = blocks[blocks.length - 1]?.containerKey
    const fallback = blocks.filter((block) => block.containerKey === lastContainerKey)
    return fallback.length > 0 ? fallback : blocks
  }
  return blocks.slice(firstVisibleIndex)
}

function pushSentences(
  targets: SpeechSentenceTarget[],
  occurrences: WeakMap<HTMLElement, Map<string, number>>,
  element: HTMLElement,
  sentenceText: string,
  sourceId: string | undefined,
  scrollContainer: HTMLElement,
): void {
  let elementOccurrences = occurrences.get(element)
  if (!elementOccurrences) {
    elementOccurrences = new Map()
    occurrences.set(element, elementOccurrences)
  }
  for (const sentence of splitIntoSentences(sentenceText)) {
    const matchText = normalizeSpeechWhitespace(sentence)
    const spoken = sanitizeForTTS(matchText)
    if (!spoken.trim()) continue
    const occurrenceInElement = elementOccurrences.get(matchText) ?? 0
    elementOccurrences.set(matchText, occurrenceInElement + 1)
    targets.push({
      text: spoken,
      matchText,
      element,
      sourceId,
      occurrenceInElement,
      scrollContainer,
    })
  }
}

function extractPreTargets(
  root: HTMLElement,
  scrollContainer: HTMLElement,
  sourceId: string | undefined,
): SpeechSentenceTarget[] {
  const targets: SpeechSentenceTarget[] = []
  const occurrences = new WeakMap<HTMLElement, Map<string, number>>()
  const preElements = Array.from(root.querySelectorAll<HTMLElement>('pre')).filter(
    (pre) => !isExcluded(pre, root, true),
  )
  for (const pre of preElements) {
    const preSourceId = pre.closest<HTMLElement>('[data-message-id]')?.dataset.messageId ?? sourceId
    const lines = (pre.textContent ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
    for (const line of lines) {
      pushSentences(targets, occurrences, pre, line, preSourceId, scrollContainer)
    }
  }
  return targets
}

function extractBlockText(element: HTMLElement, root: HTMLElement): string {
  if (element.tagName === 'TR') {
    const rowText = collectRowText(element, root)
    return rowText && !/^[-:; ]+$/.test(rowText) ? rowText : ''
  }
  return collectVisibleText(element)
}

export function extractVisibleSpeechTargets(
  root: HTMLElement,
  options?: ExtractVisibleSpeechOptions,
): SpeechSentenceTarget[] {
  const mode = options?.mode ?? 'session-messages'
  const scrollContainer = findScrollContainer(root, options?.scrollContainer)
  const bottomInset = options?.bottomInset ?? 0

  if (mode === 'overlay') {
    const blocks = sliceToViewport(collectOverlayBlocks(root, options?.sourceId), scrollContainer, mode, bottomInset)
    const targets: SpeechSentenceTarget[] = []
    const occurrences = new WeakMap<HTMLElement, Map<string, number>>()
    for (const block of blocks) {
      const text = extractBlockText(block.element, root)
      if (text) pushSentences(targets, occurrences, block.element, text, block.sourceId, scrollContainer)
    }
    if (targets.length > 0) return targets
    return extractPreTargets(root, scrollContainer, options?.sourceId)
  }

  let containers = Array.from(root.querySelectorAll<HTMLElement>('[data-speech-role="assistant"]')).filter(
    (container) => !isExcluded(container, root),
  )
  if (containers.length === 0) {
    containers = Array.from(root.querySelectorAll<HTMLElement>('[data-message-id]')).filter(
      (container) => !isExcluded(container, root),
    )
  }

  const rawBlocks: BlockEntry[] = []
  containers.forEach((container, containerKey) => {
    const sourceId =
      container.closest<HTMLElement>('[data-message-id]')?.dataset.messageId ?? options?.sourceId
    rawBlocks.push(...collectMessageBlocks(container, root, sourceId, containerKey))
  })

  const blocks = sliceToViewport(rawBlocks, scrollContainer, mode, bottomInset)
  const targets: SpeechSentenceTarget[] = []
  const occurrences = new WeakMap<HTMLElement, Map<string, number>>()
  for (const block of blocks) {
    const text = extractBlockText(block.element, root)
    if (text) pushSentences(targets, occurrences, block.element, text, block.sourceId, scrollContainer)
  }
  return targets
}
