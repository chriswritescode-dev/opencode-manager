import { describe, it, expect } from 'vitest'
import type { UsageRange } from '@opencode-manager/shared/schemas'
import { buildUsageWindows, formatLocalDate } from '../../../src/services/usage/windows'
import type { UsageWindow } from '../../../src/services/usage/windows'

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

interface RangeCase {
  range: UsageRange
  count: number
  unit: 'hour' | 'day'
}

interface ZoneInstants {
  timezone: string
  instants: number[]
}

const RANGES: RangeCase[] = [
  { range: '24h', count: 24, unit: 'hour' },
  { range: '7d', count: 7, unit: 'day' },
  { range: '30d', count: 30, unit: 'day' },
  { range: '90d', count: 90, unit: 'day' },
]

const ZONE_INSTANTS: ZoneInstants[] = [
  {
    timezone: 'UTC',
    instants: [
      Date.UTC(2026, 5, 15, 0, 0, 0, 0),
      Date.UTC(2026, 5, 15, 12, 34, 56, 789),
      Date.UTC(2026, 11, 31, 23, 59, 59, 999),
    ],
  },
  {
    timezone: 'Asia/Kathmandu',
    instants: [
      Date.UTC(2026, 0, 10, 12, 0),
      Date.UTC(2026, 5, 15, 18, 14, 59),
      Date.UTC(2026, 5, 15, 18, 20),
    ],
  },
  {
    timezone: 'America/New_York',
    instants: [
      Date.UTC(2026, 2, 8, 4, 55),
      Date.UTC(2026, 2, 8, 6, 30),
      Date.UTC(2026, 2, 8, 7, 30),
      Date.UTC(2026, 2, 9, 4, 5),
      Date.UTC(2026, 10, 1, 3, 55),
      Date.UTC(2026, 10, 1, 5, 30),
      Date.UTC(2026, 10, 1, 6, 30),
      Date.UTC(2026, 10, 2, 5, 5),
    ],
  },
  {
    timezone: 'Europe/London',
    instants: [
      Date.UTC(2026, 2, 28, 23, 55),
      Date.UTC(2026, 2, 29, 0, 30),
      Date.UTC(2026, 2, 29, 1, 30),
      Date.UTC(2026, 2, 29, 23, 5),
      Date.UTC(2026, 9, 24, 23, 5),
      Date.UTC(2026, 9, 25, 0, 30),
      Date.UTC(2026, 9, 25, 1, 30),
      Date.UTC(2026, 9, 26, 0, 5),
    ],
  },
  {
    timezone: 'Australia/Lord_Howe',
    instants: [
      Date.UTC(2026, 3, 4, 12, 55),
      Date.UTC(2026, 3, 4, 14, 30),
      Date.UTC(2026, 3, 4, 15, 30),
      Date.UTC(2026, 3, 5, 13, 35),
      Date.UTC(2026, 9, 3, 13, 25),
      Date.UTC(2026, 9, 3, 15, 0),
      Date.UTC(2026, 9, 3, 16, 0),
      Date.UTC(2026, 9, 4, 13, 5),
    ],
  },
  {
    timezone: 'America/Havana',
    instants: [
      Date.UTC(2026, 2, 8, 4, 30),
      Date.UTC(2026, 2, 8, 5, 30),
      Date.UTC(2026, 2, 9, 4, 5),
      Date.UTC(2026, 10, 1, 4, 30),
      Date.UTC(2026, 10, 1, 5, 30),
      Date.UTC(2026, 10, 2, 5, 5),
    ],
  },
  {
    timezone: 'Africa/Cairo',
    instants: [
      Date.UTC(2026, 3, 23, 21, 55),
      Date.UTC(2026, 3, 23, 22, 5),
      Date.UTC(2026, 3, 24, 21, 5),
      Date.UTC(2026, 9, 29, 20, 30),
      Date.UTC(2026, 9, 29, 21, 30),
      Date.UTC(2026, 9, 29, 22, 5),
      Date.UTC(2026, 9, 30, 21, 5),
    ],
  },
  {
    timezone: 'Pacific/Chatham',
    instants: [
      Date.UTC(2026, 3, 4, 11, 5),
      Date.UTC(2026, 3, 4, 11, 25),
      Date.UTC(2026, 3, 4, 12, 45),
      Date.UTC(2026, 3, 4, 13, 45),
      Date.UTC(2026, 8, 26, 10, 10),
      Date.UTC(2026, 8, 26, 10, 30),
      Date.UTC(2026, 8, 26, 12, 45),
      Date.UTC(2026, 8, 26, 13, 45),
    ],
  },
]

function windowAt(windows: UsageWindow[], index: number): UsageWindow {
  const found = windows[index]
  if (!found) {
    throw new Error(`Missing window at index ${index}`)
  }
  return found
}

function localWall(timezone: string, timestamp: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(timestamp)
  let year = 0
  let month = 0
  let day = 0
  for (const part of parts) {
    if (part.type === 'year') {
      year = Number(part.value)
    } else if (part.type === 'month') {
      month = Number(part.value)
    } else if (part.type === 'day') {
      day = Number(part.value)
    }
  }
  return Date.UTC(year, month - 1, day)
}

function utcDateText(timestamp: number): string {
  const date = new Date(timestamp)
  const year = String(date.getUTCFullYear())
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

describe('buildUsageWindows', () => {
  it('builds 24 hourly windows with the last window containing now', () => {
    const now = Date.UTC(2026, 5, 15, 12, 34, 56, 789)
    const result = buildUsageWindows('24h', 'UTC', now)
    const lastStart = Date.UTC(2026, 5, 15, 12, 0, 0, 0)
    expect(result.unit).toBe('hour')
    expect(result.windows).toHaveLength(24)
    expect(result.from).toBe(lastStart - 23 * HOUR_MS)
    expect(result.to).toBe(lastStart + HOUR_MS)
    for (let i = 0; i < 24; i++) {
      const window = windowAt(result.windows, i)
      const expectedStart = lastStart - (23 - i) * HOUR_MS
      expect(window.start).toBe(expectedStart)
      expect(window.end).toBe(expectedStart + HOUR_MS)
    }
    const last = windowAt(result.windows, 23)
    expect(last.start).toBeLessThanOrEqual(now)
    expect(now).toBeLessThan(last.end)
  })

  it('builds UTC daily windows ending at tomorrow local midnight', () => {
    const now = Date.UTC(2026, 5, 15, 12, 34, 56, 789)
    const dailyCases: Array<{ range: UsageRange; count: number }> = [
      { range: '7d', count: 7 },
      { range: '30d', count: 30 },
      { range: '90d', count: 90 },
    ]
    for (const { range, count } of dailyCases) {
      const result = buildUsageWindows(range, 'UTC', now)
      const today = Date.UTC(2026, 5, 15)
      const tomorrow = Date.UTC(2026, 5, 16)
      const firstStart = today - (count - 1) * DAY_MS
      expect(result.unit).toBe('day')
      expect(result.windows).toHaveLength(count)
      expect(result.from).toBe(firstStart)
      expect(result.to).toBe(tomorrow)
      for (let i = 0; i < count; i++) {
        const window = windowAt(result.windows, i)
        expect(window.start).toBe(firstStart + i * DAY_MS)
        expect(window.end).toBe(firstStart + (i + 1) * DAY_MS)
      }
      const last = windowAt(result.windows, count - 1)
      expect(last.end).toBe(tomorrow)
    }
  })

  it('rounds 24h windows to the local hour in a non-UTC zone', () => {
    const now = Date.UTC(2026, 0, 15, 14, 37, 45, 123)
    const result = buildUsageWindows('24h', 'Asia/Kathmandu', now)
    expect(result.windows).toHaveLength(24)
    const last = windowAt(result.windows, 23)
    expect(last.start).toBe(Date.UTC(2026, 0, 15, 14, 15, 0, 0))
    expect(last.end).toBe(Date.UTC(2026, 0, 15, 15, 15, 0, 0))
    expect(last.start).toBeLessThanOrEqual(now)
    expect(now).toBeLessThan(last.end)
  })

  it('window-partition: partitions every range into contiguous ordered local windows across DST and midnight', () => {
    for (const zone of ZONE_INSTANTS) {
      for (const now of zone.instants) {
        for (const expected of RANGES) {
          const label = `${zone.timezone} ${expected.range} ${new Date(now).toISOString()}`
          const result = buildUsageWindows(expected.range, zone.timezone, now)
          expect(result.windows, label).toHaveLength(expected.count)
          expect(result.unit, label).toBe(expected.unit)
          expect(result.from, label).toBe(windowAt(result.windows, 0).start)
          expect(result.to, label).toBe(windowAt(result.windows, expected.count - 1).end)
          for (let i = 0; i < expected.count; i++) {
            const window = windowAt(result.windows, i)
            expect(window.end, label).toBeGreaterThan(window.start)
            if (i > 0) {
              expect(window.start, label).toBe(windowAt(result.windows, i - 1).end)
            }
            if (expected.unit === 'hour') {
              expect(window.end - window.start, label).toBe(HOUR_MS)
            }
          }
          const last = windowAt(result.windows, expected.count - 1)
          expect(last.start, label).toBeLessThanOrEqual(now)
          expect(now, label).toBeLessThan(last.end)
          if (expected.unit === 'day') {
            const todayWall = localWall(zone.timezone, now)
            for (let i = 0; i < expected.count; i++) {
              const window = windowAt(result.windows, i)
              const wall = todayWall - (expected.count - 1 - i) * DAY_MS
              expect(formatLocalDate(zone.timezone, window.start), label).toBe(utcDateText(wall))
            }
            expect(formatLocalDate(zone.timezone, last.end), label).toBe(
              utcDateText(todayWall + DAY_MS),
            )
          }
        }
      }
    }
  })
})

describe('formatLocalDate', () => {
  it('returns the local calendar date for UTC and non-UTC zones around midnight', () => {
    expect(formatLocalDate('UTC', Date.UTC(2026, 2, 8, 1, 30))).toBe('2026-03-08')
    expect(formatLocalDate('America/New_York', Date.UTC(2026, 2, 8, 4, 30))).toBe('2026-03-07')
    expect(formatLocalDate('America/New_York', Date.UTC(2026, 2, 8, 5, 0))).toBe('2026-03-08')
    expect(formatLocalDate('Asia/Kathmandu', Date.UTC(2026, 5, 15, 18, 20))).toBe('2026-06-16')
    expect(formatLocalDate('Asia/Kathmandu', Date.UTC(2026, 5, 15, 18, 14, 59))).toBe(
      '2026-06-15',
    )
  })
})
