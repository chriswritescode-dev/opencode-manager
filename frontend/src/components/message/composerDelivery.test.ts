import { describe, expect, it } from 'vitest'
import { resolveDelivery, type ComposerDelivery } from './composerDelivery'

describe('resolveDelivery', () => {
  it.each<[boolean, ComposerDelivery | undefined, ComposerDelivery | undefined]>([
    [false, undefined, undefined],
    [false, 'steer', undefined],
    [false, 'queue', undefined],
    [true, undefined, 'steer'],
    [true, 'steer', 'steer'],
    [true, 'queue', 'queue'],
  ])(
    'resolves busy=%s choice=%s to %s',
    (isBusy, choice, expected) => {
      expect(resolveDelivery({ isBusy, choice })).toBe(expected)
    },
  )
})
