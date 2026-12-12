import { describe, expect, it } from 'vitest'
import { composePromptWithPastedTexts, countPastedLines, shouldConvertPaste } from './pastedText'

const lines = (count: number) => Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n')

describe('shouldConvertPaste', () => {
  it.each([
    { label: 'twelve lines', text: lines(12), expected: false },
    { label: 'thirteen lines', text: lines(13), expected: true },
    { label: 'a thousand characters', text: 'a'.repeat(1000), expected: false },
    { label: 'a thousand and one characters', text: 'a'.repeat(1001), expected: true },
    { label: 'a short paste', text: 'hello there', expected: false },
  ])('returns $expected for $label', ({ text, expected }) => {
    expect(shouldConvertPaste(text)).toBe(expected)
  })
})

describe('countPastedLines', () => {
  it('counts an empty paste as zero lines', () => {
    expect(countPastedLines('')).toBe(0)
  })

  it('counts single and multi line pastes', () => {
    expect(countPastedLines('one')).toBe(1)
    expect(countPastedLines('one\ntwo\nthree')).toBe(3)
  })
})

describe('composePromptWithPastedTexts', () => {
  it('appends each pasted text after the prompt separated by a blank line', () => {
    expect(composePromptWithPastedTexts('Summarize this', ['first\nblock', 'second'])).toBe(
      'Summarize this\n\nfirst\nblock\n\nsecond',
    )
  })

  it('uses only the pasted texts when the prompt is empty', () => {
    expect(composePromptWithPastedTexts('', ['first', 'second'])).toBe('first\n\nsecond')
  })

  it('returns the prompt unchanged when nothing was pasted', () => {
    expect(composePromptWithPastedTexts('Just a message', [])).toBe('Just a message')
  })
})
