import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActiveSpeechHighlight } from '@/contexts/tts-context'
import { applySpeechHighlight, clearSpeechHighlight, findSentenceRange } from './speechHighlight'

class FakeHighlight {
  constructor(readonly range: Range) {}
}

const registry = new Map<string, unknown>()

function getElement(id: string): HTMLElement {
  const element = document.getElementById(id)
  if (!(element instanceof HTMLElement)) throw new Error(`Missing #${id}`)
  return element
}

function getHighlightEntry(): FakeHighlight {
  const entry = registry.get('tts-sentence')
  if (!(entry instanceof FakeHighlight)) throw new Error('expected a FakeHighlight entry')
  return entry
}

const makeHighlight = (
  sentence: string,
  element: HTMLElement | null,
  overrides: Partial<ActiveSpeechHighlight> = {},
): ActiveSpeechHighlight => ({
  sessionId: 1,
  sentenceIndex: 0,
  totalSentences: 1,
  sentence,
  sourceId: null,
  isUserSkip: false,
  target: {
    text: sentence,
    matchText: sentence,
    element,
    occurrenceInElement: 0,
  },
  ...overrides,
})

const stubRect = (element: Element, top: number, bottom: number, left = 0, width = 800) => {
  element.getBoundingClientRect = () => new DOMRect(left, top, width, bottom - top)
}

beforeEach(() => {
  registry.clear()
  vi.stubGlobal('CSS', {
    highlights: registry,
    escape: (value: string) => value.replace(/["\\]/g, '\\$&'),
  })
  vi.stubGlobal('Highlight', FakeHighlight)
})

afterEach(() => {
  clearSpeechHighlight()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('findSentenceRange', () => {
  it('matches sentences spanning inline elements across collapsed whitespace', () => {
    document.body.innerHTML = '<p id="p">Hello <strong>bold</strong>   world with <code>code</code>.</p>'
    const paragraph = getElement('p')

    const range = findSentenceRange(paragraph, 'Hello bold world with code.')

    expect(range).not.toBeNull()
    expect(range?.toString().replace(/\s+/g, ' ')).toBe('Hello bold world with code.')
  })

  it('selects the requested occurrence for duplicate sentences', () => {
    document.body.innerHTML = '<p id="p">Dup here. Dup here.</p>'
    const paragraph = getElement('p')

    const first = findSentenceRange(paragraph, 'Dup here.', 0)
    const second = findSentenceRange(paragraph, 'Dup here.', 1)

    expect(first?.startOffset).toBe(0)
    expect(second?.startOffset).toBe(10)
    expect(second?.toString()).toBe('Dup here.')
    expect(findSentenceRange(paragraph, 'Dup here.', 2)).toBeNull()
  })

  it('matches case-insensitively and handles table rows', () => {
    document.body.innerHTML = `
      <p id="p">Hello World.</p>
      <table><tbody><tr id="row"><td>Alpha cell</td><td>Beta cell</td></tr></tbody></table>
    `
    const paragraph = getElement('p')
    const row = getElement('row')

    expect(findSentenceRange(paragraph, 'hello world.')?.toString()).toBe('Hello World.')
    expect(findSentenceRange(row, 'Alpha cell; Beta cell')).not.toBeNull()
    expect(findSentenceRange(row, 'Beta cell')).not.toBeNull()
  })
})

describe('applySpeechHighlight and clearSpeechHighlight', () => {
  it('registers the CSS highlight, marks the block, and clears prior blocks on advance', () => {
    document.body.innerHTML = '<p id="one">First sentence.</p><p id="two">Second sentence.</p>'
    const one = getElement('one')
    const two = getElement('two')

    applySpeechHighlight(makeHighlight('First sentence.', one))

    expect(one.getAttribute('data-tts-active-block')).toBe('true')
    expect(one.getAttribute('data-tts-active-sentence')).toBe('First sentence.')
    expect(registry.get('tts-sentence')).toBeInstanceOf(FakeHighlight)
    expect(getHighlightEntry().range.toString()).toBe('First sentence.')

    applySpeechHighlight(makeHighlight('Second sentence.', two))

    expect(one.hasAttribute('data-tts-active-block')).toBe(false)
    expect(one.hasAttribute('data-tts-active-sentence')).toBe(false)
    expect(two.getAttribute('data-tts-active-block')).toBe('true')
    expect(getHighlightEntry().range.toString()).toBe('Second sentence.')

    clearSpeechHighlight()

    expect(two.hasAttribute('data-tts-active-block')).toBe(false)
    expect(two.hasAttribute('data-tts-active-sentence')).toBe(false)
    expect(registry.has('tts-sentence')).toBe(false)
  })

  it('resolves the target element by sourceId when the stored element is missing', () => {
    document.body.innerHTML = '<div data-message-id="msg-1"><p id="target">Resolved from source.</p></div>'
    const target = getElement('target')

    applySpeechHighlight(
      makeHighlight('Resolved from source.', null, {
        sourceId: 'msg-1',
        target: {
          text: 'Resolved from source.',
          matchText: 'Resolved from source.',
          element: null,
          sourceId: 'msg-1',
          occurrenceInElement: 0,
        },
      }),
    )

    expect(target.getAttribute('data-tts-active-block')).toBe('true')
    expect(target.getAttribute('data-tts-active-sentence')).toBe('Resolved from source.')
    expect(registry.get('tts-sentence')).toBeInstanceOf(FakeHighlight)
  })

  it('auto-scrolls only when the target is outside the safe viewport zone', () => {
    const container = document.createElement('div')
    container.style.overflowY = 'auto'
    const paragraph = document.createElement('p')
    paragraph.textContent = 'Scroll target.'
    container.appendChild(paragraph)
    document.body.appendChild(container)
    Object.defineProperty(container, 'scrollHeight', { value: 2000, configurable: true })
    Object.defineProperty(container, 'clientHeight', { value: 600, configurable: true })
    stubRect(container, 0, 600, 0, 800)
    const scrollTo = vi.fn()
    Object.defineProperty(container, 'scrollTo', { value: scrollTo, configurable: true })

    const highlight = makeHighlight('Scroll target.', paragraph, {
      target: {
        text: 'Scroll target.',
        matchText: 'Scroll target.',
        element: paragraph,
        occurrenceInElement: 0,
        scrollContainer: container,
      },
    })

    container.scrollTop = 0
    stubRect(paragraph, 550, 580)
    applySpeechHighlight(highlight)
    expect(scrollTo).toHaveBeenCalledWith({ top: 358, behavior: 'smooth' })

    clearSpeechHighlight()
    container.scrollTop = 300
    stubRect(paragraph, 10, 40)
    scrollTo.mockClear()
    applySpeechHighlight(highlight)
    expect(scrollTo).toHaveBeenCalledWith({ top: 118, behavior: 'smooth' })

    clearSpeechHighlight()
    container.scrollTop = 500
    stubRect(paragraph, 200, 240)
    scrollTo.mockClear()
    applySpeechHighlight(highlight)
    expect(scrollTo).not.toHaveBeenCalled()
  })
})
