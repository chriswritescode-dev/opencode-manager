import { describe, expect, it } from 'vitest'
import { makeUsageServerResult } from '@/test/fixtures/usage'
import {
  formatBucketLabel,
  formatCount,
  formatMultiplier,
  formatPercent,
  formatSteps,
  formatWholePercent,
  providerColorClass,
  rangeEmptyTitle,
  unavailableSummary,
} from './usageFormat'

describe('usageFormat', () => {
  it('formats counts with thousands separators', () => {
    expect(formatCount(3012)).toBe('3,012')
    expect(formatCount(0)).toBe('0')
  })

  it('formats step counts with singular and plural labels', () => {
    expect(formatSteps(0)).toBe('0 steps')
    expect(formatSteps(1)).toBe('1 step')
    expect(formatSteps(3012)).toBe('3,012 steps')
  })

  it('joins unavailable server messages without repeating server names', () => {
    expect(
      unavailableSummary([
        makeUsageServerResult({
          name: 'Build box',
          status: 'unavailable',
          message: 'Build box could not be reached.',
        }),
        makeUsageServerResult({
          serverId: 'srv_kitchen',
          name: 'Kitchen',
          status: 'unavailable',
          message: 'Kitchen took too long to answer.',
        }),
      ]),
    ).toBe('Build box could not be reached. Kitchen took too long to answer.')
  })

  it('formats percentage shares', () => {
    expect(formatPercent(0.979)).toBe('97.9%')
    expect(formatPercent(0)).toBe('0.0%')
    expect(formatPercent(0.0005)).toBe('<0.1%')
    expect(formatPercent(0.001)).toBe('0.1%')
  })

  it('formats whole percentages', () => {
    expect(formatWholePercent(0.98)).toBe('98%')
    expect(formatWholePercent(0.12)).toBe('12%')
    expect(formatWholePercent(0)).toBe('0%')
    expect(formatWholePercent(1)).toBe('100%')
    expect(formatWholePercent(0.002)).toBe('<1%')
  })

  it('formats multipliers', () => {
    expect(formatMultiplier(10)).toBe('10.0x')
    expect(formatMultiplier(1.85)).toBe('1.9x')
  })

  it('formats bucket labels in the report timezone', () => {
    expect(formatBucketLabel(Date.UTC(2026, 11, 21, 14, 0, 0), 'hour', 'UTC')).toBe('2 PM')
    expect(formatBucketLabel(Date.UTC(2026, 11, 21), 'day', 'UTC')).toBe('Dec 21')
  })

  it('maps provider ranks to semantic color classes', () => {
    expect(providerColorClass(0)).toBe('bg-highlight')
    expect(providerColorClass(1)).toBe('bg-info')
    expect(providerColorClass(2)).toBe('bg-success')
    expect(providerColorClass(3)).toBe('bg-warning')
    expect(providerColorClass(4)).toBe('bg-muted-foreground')
    expect(providerColorClass(999)).toBe('bg-muted-foreground')
  })

  it('returns an empty title per range', () => {
    expect(rangeEmptyTitle('24h')).toBe('No usage in the last 24 hours')
    expect(rangeEmptyTitle('7d')).toBe('No usage in the last 7 days')
    expect(rangeEmptyTitle('30d')).toBe('No usage in the last 30 days')
    expect(rangeEmptyTitle('90d')).toBe('No usage in the last 90 days')
  })
})
