import { useCallback, useState } from 'react'
import { z } from 'zod'
import { parseJsonText } from '@opencode-manager/shared/utils'
import { UsageRangeSchema, type UsageRange } from '@opencode-manager/shared/schemas'
import { readStoredValue, writeStoredValue } from '@/lib/persistentStorage'

export const USAGE_METRIC_STORAGE_KEY = 'oc:usage:metric'
export const USAGE_RANGE_STORAGE_KEY = 'oc:usage:range'

export type UsageMetric = 'tokens' | 'cost'
const UsageMetricSchema = z.enum(['tokens', 'cost'])

const DEFAULT_METRIC: UsageMetric = 'tokens'
const DEFAULT_RANGE: UsageRange = '24h'

function readStoredMetric(): UsageMetric {
  const stored = readStoredValue(USAGE_METRIC_STORAGE_KEY)
  if (stored === null) return DEFAULT_METRIC
  const parsed = UsageMetricSchema.safeParse(parseJsonText(stored))
  return parsed.success ? parsed.data : DEFAULT_METRIC
}

function readStoredRange(): UsageRange {
  const stored = readStoredValue(USAGE_RANGE_STORAGE_KEY)
  if (stored === null) return DEFAULT_RANGE
  const parsed = UsageRangeSchema.safeParse(parseJsonText(stored))
  return parsed.success ? parsed.data : DEFAULT_RANGE
}

export interface UseUsagePreferencesReturn {
  metric: UsageMetric
  setMetric: (metric: UsageMetric) => void
  range: UsageRange
  setRange: (range: UsageRange) => void
}

export function useUsagePreferences(): UseUsagePreferencesReturn {
  const [metric, setMetricState] = useState<UsageMetric>(readStoredMetric)
  const [range, setRangeState] = useState<UsageRange>(readStoredRange)

  const setMetric = useCallback((next: UsageMetric) => {
    writeStoredValue(USAGE_METRIC_STORAGE_KEY, next)
    setMetricState(next)
  }, [])

  const setRange = useCallback((next: UsageRange) => {
    writeStoredValue(USAGE_RANGE_STORAGE_KEY, next)
    setRangeState(next)
  }, [])

  return {
    metric,
    setMetric,
    range,
    setRange,
  }
}
