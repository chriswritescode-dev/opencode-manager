import { describe, expect, it } from 'vitest'
import { deleteMentionTokenBefore } from './mentionTokens'

describe('deleteMentionTokenBefore', () => {
  const mentions = ['file.ts', 'src/app.tsx']

  it('removes the whole token when Backspace lands at its end', () => {
    expect(deleteMentionTokenBefore('read @file.ts', 13, mentions)).toEqual({
      text: 'read ',
      caret: 5,
      removedKey: 'file.ts',
    })
  })

  it('keeps text after the caret', () => {
    expect(deleteMentionTokenBefore('read @file.ts now', 13, mentions)).toEqual({
      text: 'read  now',
      caret: 5,
      removedKey: 'file.ts',
    })
  })

  it('matches mention keys case-insensitively', () => {
    expect(deleteMentionTokenBefore('@File.ts', 8, mentions)).toEqual({
      text: '',
      caret: 0,
      removedKey: 'file.ts',
    })
  })

  it('keeps a bash prefix intact', () => {
    expect(deleteMentionTokenBefore('!cat @file.ts', 13, mentions)).toEqual({
      text: '!cat ',
      caret: 5,
      removedKey: 'file.ts',
    })
  })

  it('supports path tokens', () => {
    expect(deleteMentionTokenBefore('open @src/app.tsx', 17, mentions)).toEqual({
      text: 'open ',
      caret: 5,
      removedKey: 'src/app.tsx',
    })
  })

  it('leaves the text alone when the caret is inside the token', () => {
    expect(deleteMentionTokenBefore('@file.ts', 4, mentions)).toEqual({
      text: '@file.ts',
      caret: 4,
      removedKey: null,
    })
  })

  it('leaves unknown mentions alone', () => {
    expect(deleteMentionTokenBefore('hi @unknown', 11, mentions)).toEqual({
      text: 'hi @unknown',
      caret: 11,
      removedKey: null,
    })
  })

  it('leaves plain text alone', () => {
    expect(deleteMentionTokenBefore('plain', 5, mentions)).toEqual({
      text: 'plain',
      caret: 5,
      removedKey: null,
    })
  })

  it('leaves an empty prompt alone', () => {
    expect(deleteMentionTokenBefore('', 0, mentions)).toEqual({
      text: '',
      caret: 0,
      removedKey: null,
    })
  })
})
