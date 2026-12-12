import { describe, expect, it } from 'vitest'
import {
  dictationGesture,
  initialDictationGesture,
  type DictationAction,
  type DictationGestureEvent,
  type DictationGestureState,
} from './dictationGesture'

const press = (at = 0, x = 200, y = 200): DictationGestureEvent => ({ type: 'press', x, y, at })
const move = (x: number, y: number): DictationGestureEvent => ({ type: 'move', x, y })
const release = (at: number, x = 200, y = 200): DictationGestureEvent => ({ type: 'release', x, y, at })

interface Step {
  event: DictationGestureEvent
  action: DictationAction
  phase: DictationGestureState['phase']
}

function run(steps: Step[]): DictationGestureState {
  let state = initialDictationGesture
  for (const step of steps) {
    const result = dictationGesture(state, step.event)
    expect(result.action).toBe(step.action)
    expect(result.state.phase).toBe(step.phase)
    state = result.state
  }
  return state
}

function actionsFor(events: DictationGestureEvent[]): DictationAction[] {
  let state = initialDictationGesture
  const actions: DictationAction[] = []
  for (const event of events) {
    const result = dictationGesture(state, event)
    state = result.state
    actions.push(result.action)
  }
  return actions
}

describe('dictationGesture', () => {
  it('starts recording on press', () => {
    run([{ event: press(), action: 'start', phase: 'pressing' }])
  })

  it('locks on a quick tap without movement', () => {
    run([
      { event: press(0), action: 'start', phase: 'pressing' },
      { event: release(120), action: 'lock', phase: 'locked' },
    ])
  })

  it('sends when the hold passes the threshold', () => {
    run([
      { event: press(0), action: 'start', phase: 'pressing' },
      { event: release(300), action: 'send', phase: 'done' },
    ])
  })

  it('locks when the finger slides up past the rise threshold', () => {
    const state = run([
      { event: press(0), action: 'start', phase: 'pressing' },
      { event: move(200, 155), action: 'lock', phase: 'locked' },
      { event: release(120, 200, 155), action: 'none', phase: 'locked' },
    ])
    expect(state.phase).toBe('locked')
  })

  it('cancels when the finger slides left past the cancel threshold', () => {
    run([
      { event: press(0, 300, 200), action: 'start', phase: 'pressing' },
      { event: move(230, 200), action: 'cancel', phase: 'cancelled' },
      { event: release(120, 230, 200), action: 'none', phase: 'cancelled' },
    ])
  })

  it('cancels a release that lands left of the start', () => {
    run([
      { event: press(0, 300, 200), action: 'start', phase: 'pressing' },
      { event: release(120, 220, 200), action: 'cancel', phase: 'cancelled' },
    ])
  })

  it('locks an active press or hold on request', () => {
    run([
      { event: press(0), action: 'start', phase: 'pressing' },
      { event: { type: 'lock' }, action: 'lock', phase: 'locked' },
    ])
    run([
      { event: press(0), action: 'start', phase: 'pressing' },
      { event: move(215, 205), action: 'none', phase: 'holding' },
      { event: { type: 'lock' }, action: 'lock', phase: 'locked' },
    ])
  })

  it('ignores lock while idle', () => {
    expect(dictationGesture(initialDictationGesture, { type: 'lock' }).action).toBe('none')
  })

  it('inserts when the scope bar stops a locked recording', () => {
    run([
      { event: press(0), action: 'start', phase: 'pressing' },
      { event: release(100), action: 'lock', phase: 'locked' },
      { event: { type: 'stop' }, action: 'insert', phase: 'done' },
    ])
  })

  it('cancels a locked recording from the scope bar', () => {
    run([
      { event: press(0), action: 'start', phase: 'pressing' },
      { event: release(100), action: 'lock', phase: 'locked' },
      { event: { type: 'cancel' }, action: 'cancel', phase: 'cancelled' },
    ])
  })

  it('ignores stop and release when no press is active', () => {
    expect(dictationGesture(initialDictationGesture, { type: 'stop' }).action).toBe('none')
    expect(dictationGesture(initialDictationGesture, release(100)).action).toBe('none')
    expect(dictationGesture(initialDictationGesture, { type: 'cancel' }).action).toBe('none')
  })

  it('moves into holding without action when the finger travels within thresholds', () => {
    run([
      { event: press(0), action: 'start', phase: 'pressing' },
      { event: move(210, 210), action: 'none', phase: 'holding' },
      { event: release(120), action: 'send', phase: 'done' },
    ])
  })

  it('resets to idle', () => {
    const state = run([
      { event: press(0), action: 'start', phase: 'pressing' },
      { event: release(100), action: 'lock', phase: 'locked' },
      { event: { type: 'reset' }, action: 'none', phase: 'idle' },
    ])
    expect(state).toEqual(initialDictationGesture)
  })

  it.each([
    { name: 'tap then stop', events: [press(0), release(100), { type: 'stop' } satisfies DictationGestureEvent], terminal: 'insert' },
    { name: 'hold then release', events: [press(0), release(400)], terminal: 'send' },
    { name: 'slide left', events: [press(0, 300, 200), move(200, 200)], terminal: 'cancel' },
    { name: 'tap then cancel', events: [press(0), release(100), { type: 'cancel' } satisfies DictationGestureEvent], terminal: 'cancel' },
  ])('every press ends in exactly one terminal action: $name', ({ events, terminal }) => {
    const actions = actionsFor(events).filter((action) => action !== 'none' && action !== 'start' && action !== 'lock')
    expect(actions).toEqual([terminal])
  })
})
