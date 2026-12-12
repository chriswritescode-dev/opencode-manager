import { describe, expect, it } from 'vitest'
import { formatPeekTimestamp, projectTileFor } from './drawerRowFormat'

const TONE_CLASSES = new Set([
  'bg-info/20 text-foreground',
  'bg-success/20 text-foreground',
  'bg-warning/20 text-foreground',
  'bg-highlight/20 text-foreground',
  'bg-destructive/20 text-foreground',
  'bg-accent text-foreground',
])

describe('projectTileFor', () => {
  it.each([
    { name: 'Alpha', siblings: [], initials: 'A' },
    { name: 'alpha', siblings: [], initials: 'A' },
    { name: 'Alpha', siblings: ['Beta', 'Gamma'], initials: 'A' },
    { name: 'Alpha', siblings: ['Alpha', 'Beta'], initials: 'A' },
    { name: 'Alpha', siblings: ['Artemis'], initials: 'AL' },
    { name: 'alpha', siblings: ['apollo'], initials: 'AL' },
    { name: 'Alpha Beta', siblings: ['Aurora'], initials: 'AB' },
    { name: 'Single', siblings: ['Sierra', 'Sunset'], initials: 'SI' },
    { name: '   ', siblings: [], initials: '?' },
  ])('derives $initials for $name next to $siblings', ({ name, siblings, initials }) => {
    expect(projectTileFor(name, siblings).initials).toBe(initials)
  })

  it('returns the same tile for the same project name', () => {
    expect(projectTileFor('Alpha', ['Beta'])).toEqual(projectTileFor('Alpha', ['Beta']))
    expect(projectTileFor('Alpha')).toEqual(projectTileFor('alpha'))
  })

  it('only assigns tone classes from the token set', () => {
    for (const name of ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta']) {
      expect(TONE_CLASSES.has(projectTileFor(name).toneClass)).toBe(true)
    }
  })
})

describe('formatPeekTimestamp', () => {
  const now = new Date(2026, 5, 10, 12, 0, 0).getTime()
  const at = (days: number, hours: number, minutes: number) =>
    now - days * 86_400_000 - hours * 3_600_000 - minutes * 60_000

  it.each([
    { label: 'just now', value: at(0, 0, 0), expected: 'Now' },
    { label: '30 seconds', value: at(0, 0, 0) - 30_000, expected: 'Now' },
    { label: '2 minutes', value: at(0, 0, 2), expected: '2m' },
    { label: '59 minutes', value: at(0, 0, 59), expected: '59m' },
    { label: '61 minutes', value: at(0, 1, 1), expected: '1h' },
    { label: '3 hours', value: at(0, 3, 0), expected: '3h' },
    { label: '23 hours', value: at(0, 23, 0), expected: '23h' },
    { label: 'yesterday', value: at(1, 0, 0), expected: 'Yesterday' },
    { label: 'three days ago', value: at(3, 0, 0), expected: 'Sun' },
    { label: 'ten days ago', value: at(10, 0, 0), expected: 'May 31' },
  ])('formats $label as $expected', ({ value, expected }) => {
    expect(formatPeekTimestamp(value, now)).toBe(expected)
  })

  it('never reports a future timestamp as elapsed time', () => {
    expect(formatPeekTimestamp(now + 5_000, now)).toBe('Now')
  })
})
