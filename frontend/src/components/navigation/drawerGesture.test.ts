import { describe, expect, it } from 'vitest'
import {
  drawerGestureReducer,
  drawerWidth,
  initialDrawerGesture,
  type DrawerGestureEvent,
  type DrawerGestureState,
} from './drawerGesture'

const WIDTH = 300

function begin(open = false, width = WIDTH): DrawerGestureState {
  return drawerGestureReducer(initialDrawerGesture, { type: 'start', x: 100, y: 100, t: 0, open, width })
}

function move(state: DrawerGestureState, x: number, y: number, t: number): DrawerGestureState {
  return drawerGestureReducer(state, { type: 'move', x, y, t })
}

function end(state: DrawerGestureState, t: number): DrawerGestureState {
  return drawerGestureReducer(state, { type: 'end', t })
}

describe('drawerWidth', () => {
  it('caps the drawer at 400 px', () => {
    expect(drawerWidth(1200)).toBe(400)
    expect(drawerWidth(375)).toBe(292.5)
  })
})

describe('drawerGestureReducer', () => {
  it('starts an open drawer at its full width', () => {
    const state = begin(true)

    expect(state.phase).toBe('tracking')
    expect(state.offset).toBe(WIDTH)
  })

  it.each([
    { name: 'below the axis lock', x: 107, y: 100 },
    { name: 'just below the axis lock on both axes', x: 105, y: 105 },
  ])('keeps offset unchanged $name', ({ x, y }) => {
    const state = move(begin(), x, y, 10)

    expect(state.axis).toBe('pending')
    expect(state.offset).toBe(0)
    expect(state.phase).toBe('tracking')
  })

  it('ignores vertical-dominant moves', () => {
    const state = move(begin(), 108, 130, 10)
    const further = move(state, 180, 200, 20)

    expect(state.axis).toBe('vertical')
    expect(state.phase).toBe('ignored')
    expect(further.offset).toBe(0)
  })

  it('locks horizontally after 8 px and tracks the offset', () => {
    const state = move(begin(), 140, 102, 10)

    expect(state.axis).toBe('horizontal')
    expect(state.offset).toBe(40)
  })

  it('clamps the offset to the drawer width', () => {
    const state = move(begin(), 900, 100, 10)

    expect(state.offset).toBe(WIDTH)
  })

  it('clamps the offset at zero while open', () => {
    const state = move(begin(true), -900, 100, 10)

    expect(state.offset).toBe(0)
  })

  it.each([
    { name: 'fling', x: 120, t: 20, expected: 'open' },
    { name: 'travel past 45%', x: 240, t: 1000, expected: 'open' },
  ])('opens on a $name', ({ x, t, expected }) => {
    const state = end(move(begin(), x, 100, t), t + 1)

    expect(state.intent).toBe(expected)
    expect(state.offset).toBe(WIDTH)
  })

  it('snaps back on a short slow drag', () => {
    const state = end(move(begin(), 110, 100, 500), 600)

    expect(state.intent).toBeNull()
    expect(state.offset).toBe(0)
  })

  it('closes an open drawer on a leftward fling', () => {
    const state = end(move(begin(true), 0, 100, 20), 21)

    expect(state.intent).toBe('close')
    expect(state.offset).toBe(0)
  })

  it('keeps an open drawer open on a short slow left drag', () => {
    const state = end(move(begin(true), 90, 100, 500), 600)

    expect(state.intent).toBeNull()
    expect(state.offset).toBe(WIDTH)
  })

  it('cancels back to the starting offset', () => {
    const dragged = move(begin(), 200, 100, 10)
    const state = drawerGestureReducer(dragged, { type: 'cancel' })

    expect(state.phase).toBe('idle')
    expect(state.offset).toBe(0)
  })

  it.each([
    { name: 'vertical', from: move(begin(), 100, 160, 10) },
    { name: 'pending', from: begin() },
  ])('does not commit an unresolved $name gesture', ({ from }) => {
    const state = end(from, 200)

    expect(state.intent).toBeNull()
  })

  it('does not change offset for unrelated events after the gesture ends', () => {
    const settles: DrawerGestureEvent = { type: 'end', t: 20 }
    const finished = drawerGestureReducer(move(begin(), 240, 100, 10), settles)
    const next = drawerGestureReducer(finished, { type: 'move', x: 200, y: 100, t: 30 })

    expect(next).toBe(finished)
  })
})
