import { describe, expect, it } from 'vitest'
import {
  annotationStrokesReducer,
  type AnnotationStroke,
} from './annotationStrokes'

const first: AnnotationStroke = {
  color: '#ffffff',
  width: 0.01,
  points: [{ x: 0.1, y: 0.2 }],
}

const second: AnnotationStroke = {
  color: '#ff0000',
  width: 0.02,
  points: [{ x: 0.3, y: 0.4 }, { x: 0.5, y: 0.6 }],
}

describe('annotationStrokesReducer', () => {
  it.each([
    { name: 'adds a stroke', state: [], action: { type: 'add' as const, stroke: first }, expected: [first] },
    { name: 'adds to existing strokes', state: [first], action: { type: 'add' as const, stroke: second }, expected: [first, second] },
    { name: 'undoes the last stroke', state: [first, second], action: { type: 'undo' as const }, expected: [first] },
    { name: 'undoes the only stroke', state: [first], action: { type: 'undo' as const }, expected: [] },
    { name: 'undoes nothing on an empty list', state: [], action: { type: 'undo' as const }, expected: [] },
    { name: 'clears every stroke', state: [first, second], action: { type: 'clear' as const }, expected: [] },
    { name: 'clears an empty list', state: [], action: { type: 'clear' as const }, expected: [] },
  ])('$name', ({ state, action, expected }) => {
    expect(annotationStrokesReducer(state, action)).toEqual(expected)
  })

  it('does not mutate the previous strokes', () => {
    const state = [first]
    const next = annotationStrokesReducer(state, { type: 'add', stroke: second })

    expect(state).toEqual([first])
    expect(next).not.toBe(state)
  })
})
