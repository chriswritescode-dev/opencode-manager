import { afterEach, describe, expect, it } from 'vitest'
import { normalizeSpeechWhitespace, splitIntoSentences } from './speechSentences'
import { extractVisibleSpeechTargets } from './visibleSpeech'

const stubRect = (element: Element, top: number, bottom: number, left = 0, width = 100) => {
  element.getBoundingClientRect = () => new DOMRect(left, top, width, bottom - top)
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('splitIntoSentences', () => {
  it('splits multiple sentences while preserving abbreviations, decimals, and versions', () => {
    expect(splitIntoSentences('Hello world. "How are you?" Great!')).toEqual([
      'Hello world.',
      '"How are you?"',
      'Great!',
    ])
    expect(
      splitIntoSentences('Dr. Smith checked v2.0.15 and 3.14 in Fig. 2, i.e. fast, e.g. now, vs. later, etc. Next.'),
    ).toEqual([
      'Dr. Smith checked v2.0.15 and 3.14 in Fig. 2, i.e. fast, e.g. now, vs. later, etc. Next.',
    ])
    expect(splitIntoSentences('Mr. A met Mrs. B, Ms. C, Prof. D, Sr. E, Jr. F, No. 7, and St. George. Done.')).toEqual([
      'Mr. A met Mrs. B, Ms. C, Prof. D, Sr. E, Jr. F, No. 7, and St. George.',
      'Done.',
    ])
  })

  it('splits newlines into paragraphs and sentences and ignores empty input', () => {
    expect(splitIntoSentences('First line\nSecond line. Still second.\n\nThird line')).toEqual([
      'First line',
      'Second line.',
      'Still second.',
      'Third line',
    ])
    expect(splitIntoSentences('')).toEqual([])
    expect(splitIntoSentences('   \n\t  ')).toEqual([])
    expect(normalizeSpeechWhitespace('  a \n\t b  ')).toBe('a b')
  })
})

describe('extractVisibleSpeechTargets in session-messages mode', () => {
  it('extracts assistant prose in document order, skipping pre, buttons, chrome, and user messages', () => {
    const root = document.createElement('div')
    root.innerHTML = `
      <div data-message-id="u1"><p>User question.</p></div>
      <div data-message-id="a1">
        <div data-speech-role="assistant">
          <h2>Heading</h2>
          <p>First <strong>bold</strong> sentence. Second sentence!</p>
          <pre><code>const x = 1</code></pre>
          <button>Copy</button>
          <span data-tts-chrome="true">Chrome</span>
          <ul>
            <li><p>Nested item.</p></li>
            <li>Plain item</li>
          </ul>
        </div>
      </div>
    `
    document.body.appendChild(root)

    const targets = extractVisibleSpeechTargets(root, { mode: 'session-messages' })

    expect(targets.map((target) => target.matchText)).toEqual([
      'Heading',
      'First bold sentence.',
      'Second sentence!',
      'Nested item.',
      'Plain item',
    ])
    expect(targets.every((target) => target.sourceId === 'a1')).toBe(true)
    expect(targets[1]?.text).toBe('First bold sentence.')
  })

  it('falls back to data-message-id containers when speech-role markers are absent', () => {
    const root = document.createElement('div')
    root.innerHTML = `
      <div data-message-id="a1"><p>Bare assistant text.</p></div>
      <div data-message-id="a2">Plain container text.</div>
    `
    document.body.appendChild(root)

    const targets = extractVisibleSpeechTargets(root)

    expect(targets.map((target) => target.matchText)).toEqual([
      'Bare assistant text.',
      'Plain container text.',
    ])
    expect(targets.map((target) => target.sourceId)).toEqual(['a1', 'a2'])
  })

  it('slices from the first visible block and continues downward', () => {
    const root = document.createElement('div')
    root.innerHTML = `
      <div data-message-id="a1">
        <div data-speech-role="assistant">
          <p>Above one.</p>
          <p>Visible two.</p>
          <p>Below three.</p>
        </div>
      </div>
    `
    document.body.appendChild(root)
    const container = document.createElement('div')
    stubRect(container, 100, 900, 0, 800)
    const paragraphs = root.querySelectorAll('p')
    stubRect(paragraphs[0]!, 0, 40)
    stubRect(paragraphs[1]!, 150, 190)
    stubRect(paragraphs[2]!, 250, 290)

    const targets = extractVisibleSpeechTargets(root, {
      mode: 'session-messages',
      scrollContainer: container,
    })

    expect(targets.map((target) => target.matchText)).toEqual(['Visible two.', 'Below three.'])
    expect(targets.every((target) => target.scrollContainer === container)).toBe(true)
  })

  it('falls back to the last assistant message when all blocks are above the viewport', () => {
    const root = document.createElement('div')
    root.innerHTML = `
      <div data-message-id="a1">
        <div data-speech-role="assistant"><p>Old one.</p><p>Old two.</p></div>
      </div>
      <div data-message-id="a2">
        <div data-speech-role="assistant"><p>New one.</p><p>New two.</p></div>
      </div>
    `
    document.body.appendChild(root)
    const container = document.createElement('div')
    stubRect(container, 500, 1300, 0, 800)
    const paragraphs = root.querySelectorAll('p')
    paragraphs.forEach((paragraph, index) => {
      stubRect(paragraph, 0, 20 + index * 30)
    })

    const targets = extractVisibleSpeechTargets(root, {
      mode: 'session-messages',
      scrollContainer: container,
    })

    expect(targets.map((target) => target.matchText)).toEqual(['New one.', 'New two.'])
    expect(targets.every((target) => target.sourceId === 'a2')).toBe(true)
  })

  it('tracks duplicate sentence occurrences in one block', () => {
    const root = document.createElement('div')
    root.innerHTML = `
      <div data-message-id="a1">
        <div data-speech-role="assistant"><p>Echo now. Echo now.</p></div>
      </div>
    `
    document.body.appendChild(root)

    const targets = extractVisibleSpeechTargets(root, { mode: 'session-messages' })

    expect(targets.map((target) => target.matchText)).toEqual(['Echo now.', 'Echo now.'])
    expect(targets.map((target) => target.occurrenceInElement)).toEqual([0, 1])
    expect(targets[0]?.element).toBe(targets[1]?.element)
  })

  it('joins table row cells with semicolons and skips empty rows', () => {
    const root = document.createElement('div')
    root.innerHTML = `
      <div data-message-id="a1">
        <div data-speech-role="assistant">
          <table>
            <tbody>
              <tr><td>Alpha</td><td>Beta</td></tr>
              <tr><td> </td><td></td></tr>
              <tr><td>Gamma</td><td>Delta</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    `
    document.body.appendChild(root)

    const targets = extractVisibleSpeechTargets(root, { mode: 'session-messages' })

    expect(targets.map((target) => target.matchText)).toEqual(['Alpha; Beta', 'Gamma; Delta'])
  })
})

describe('extractVisibleSpeechTargets in overlay mode', () => {
  it('reads headings, paragraphs, and list items while skipping controls and tabs', () => {
    const root = document.createElement('div')
    root.innerHTML = `
      <h2>Overlay Heading</h2>
      <p>Overlay prose <button>Copy</button> sentence.</p>
      <ul><li>List entry</li></ul>
      <button>Close</button>
      <div role="tablist"><div role="tab">Tab text</div></div>
      <pre>code line</pre>
    `
    document.body.appendChild(root)

    const targets = extractVisibleSpeechTargets(root, { mode: 'overlay' })

    expect(targets.map((target) => target.matchText)).toEqual([
      'Overlay Heading',
      'Overlay prose sentence.',
      'List entry',
    ])
  })

  it('falls back to non-empty pre lines when no prose blocks exist', () => {
    const root = document.createElement('div')
    root.innerHTML = '<pre>first log line\n\nsecond log line</pre>'
    document.body.appendChild(root)

    const targets = extractVisibleSpeechTargets(root, { mode: 'overlay' })

    expect(targets.map((target) => target.matchText)).toEqual(['first log line', 'second log line'])
    expect(targets.every((target) => target.element?.tagName === 'PRE')).toBe(true)
  })
})
