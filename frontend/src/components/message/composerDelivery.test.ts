import { describe, expect, it } from 'vitest'
import { resolveDelivery, type ComposerDelivery } from './composerDelivery'

describe('resolveDelivery', () => {
  it.each<[boolean, boolean, ComposerDelivery | undefined, ComposerDelivery | undefined]>([
    [false, false, undefined, undefined],
    [true, false, undefined, undefined],
    [false, false, 'steer', undefined],
    [true, false, 'steer', undefined],
    [false, true, undefined, 'queue'],
    [false, true, 'steer', 'queue'],
    [false, true, 'queue', 'queue'],
    [true, true, undefined, 'steer'],
    [true, true, 'steer', 'steer'],
    [true, true, 'queue', 'queue'],
  ])(
    'resolves mobile=%s streaming=%s choice=%s to %s',
    (isMobile, isStreaming, choice, expected) => {
      expect(resolveDelivery({ isMobile, isStreaming, choice })).toBe(expected)
    },
  )
})
