import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { readStoredValue, writeStoredValue } from '@/lib/persistentStorage'
import {
  USAGE_METRIC_STORAGE_KEY,
  USAGE_RANGE_STORAGE_KEY,
  useUsagePreferences,
} from './useUsagePreferences'

describe('useUsagePreferences', () => {
  it('defaults to tokens and 24h with empty storage', () => {
    const { result } = renderHook(() => useUsagePreferences())

    expect(result.current.metric).toBe('tokens')
    expect(result.current.range).toBe('24h')
  })

  it('reads stored metric and range values', () => {
    writeStoredValue(USAGE_METRIC_STORAGE_KEY, 'cost')
    writeStoredValue(USAGE_RANGE_STORAGE_KEY, '7d')

    const { result } = renderHook(() => useUsagePreferences())

    expect(result.current.metric).toBe('cost')
    expect(result.current.range).toBe('7d')
  })

  it('updates values, persists JSON under the exact keys, and reads them after remounting', () => {
    const { result, unmount } = renderHook(() => useUsagePreferences())

    act(() => { result.current.setMetric('cost') })
    act(() => { result.current.setRange('30d') })

    expect(result.current.metric).toBe('cost')
    expect(result.current.range).toBe('30d')
    expect(readStoredValue(USAGE_METRIC_STORAGE_KEY)).toBe('"cost"')
    expect(readStoredValue(USAGE_RANGE_STORAGE_KEY)).toBe('"30d"')

    unmount()

    const remounted = renderHook(() => useUsagePreferences())
    expect(remounted.result.current.metric).toBe('cost')
    expect(remounted.result.current.range).toBe('30d')
  })

  it('falls back to defaults for damaged JSON in each key independently', () => {
    localStorage.setItem(USAGE_METRIC_STORAGE_KEY, 'not-json{{')
    writeStoredValue(USAGE_RANGE_STORAGE_KEY, '90d')

    const { result } = renderHook(() => useUsagePreferences())

    expect(result.current.metric).toBe('tokens')
    expect(result.current.range).toBe('90d')
  })

  it('falls back to defaults for invalid values in each key independently', () => {
    writeStoredValue(USAGE_METRIC_STORAGE_KEY, 'cost')
    localStorage.setItem(USAGE_RANGE_STORAGE_KEY, '"weekly"')

    const { result } = renderHook(() => useUsagePreferences())

    expect(result.current.metric).toBe('cost')
    expect(result.current.range).toBe('24h')
  })

  it('falls back to defaults when both stored values are invalid', () => {
    localStorage.setItem(USAGE_METRIC_STORAGE_KEY, '"free"')
    localStorage.setItem(USAGE_RANGE_STORAGE_KEY, 'not-json{{')

    const { result } = renderHook(() => useUsagePreferences())

    expect(result.current.metric).toBe('tokens')
    expect(result.current.range).toBe('24h')
  })

  it('keeps setters stable across rerenders', () => {
    const { result, rerender } = renderHook(() => useUsagePreferences())
    const firstSetMetric = result.current.setMetric
    const firstSetRange = result.current.setRange

    rerender()

    expect(result.current.setMetric).toBe(firstSetMetric)
    expect(result.current.setRange).toBe(firstSetRange)
  })
})
