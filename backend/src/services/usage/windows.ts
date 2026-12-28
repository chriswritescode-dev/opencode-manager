import type { UsageRange } from '@opencode-manager/shared/schemas'

export interface UsageWindow {
  start: number
  end: number
}

export interface UsageWindows {
  unit: 'hour' | 'day'
  from: number
  to: number
  windows: UsageWindow[]
}

interface LocalParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
const formatterCache = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timezone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timezone)
  if (cached) {
    return cached
  }
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  formatterCache.set(timezone, formatter)
  return formatter
}

function localParts(timezone: string, timestamp: number): LocalParts {
  const parts = formatterFor(timezone).formatToParts(timestamp)
  const local: LocalParts = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0 }
  for (const part of parts) {
    if (part.type === 'year') {
      local.year = Number(part.value)
    } else if (part.type === 'month') {
      local.month = Number(part.value)
    } else if (part.type === 'day') {
      local.day = Number(part.value)
    } else if (part.type === 'hour') {
      local.hour = Number(part.value)
    } else if (part.type === 'minute') {
      local.minute = Number(part.value)
    } else if (part.type === 'second') {
      local.second = Number(part.value)
    }
  }
  return local
}

function localDateAsUtc(timezone: string, timestamp: number): number {
  const parts = localParts(timezone, timestamp)
  return Date.UTC(parts.year, parts.month - 1, parts.day)
}

function wallClockAsUtc(timezone: string, timestamp: number): number {
  const parts = localParts(timezone, timestamp)
  return Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  )
}

function localMidnight(timezone: string, wall: number): number {
  const offsetAt = (t: number) => wallClockAsUtc(timezone, t) - Math.floor(t / 1000) * 1000
  const candidates = [wall - offsetAt(wall - DAY_MS), wall - offsetAt(wall + DAY_MS)]
  candidates.sort((a, b) => a - b)
  const matched = candidates.find((t) => localDateAsUtc(timezone, t) === wall)
  if (matched !== undefined) {
    return matched
  }
  return candidates[1] ?? wall
}

function hourlyWindows(timezone: string, now: number): UsageWindows {
  const floored = Math.floor(now / 1000) * 1000
  const parts = localParts(timezone, floored)
  const lastStart = floored - parts.minute * 60_000 - parts.second * 1000
  const from = lastStart - 23 * HOUR_MS
  const to = lastStart + HOUR_MS
  const windows: UsageWindow[] = []
  for (let i = 0; i < 24; i++) {
    const start = from + i * HOUR_MS
    windows.push({ start, end: start + HOUR_MS })
  }
  return { unit: 'hour', from, to, windows }
}

function dayCount(range: Exclude<UsageRange, '24h'>): number {
  if (range === '7d') {
    return 7
  }
  if (range === '30d') {
    return 30
  }
  return 90
}

function dailyWindows(timezone: string, now: number, range: Exclude<UsageRange, '24h'>): UsageWindows {
  const count = dayCount(range)
  const todayWall = localDateAsUtc(timezone, now)
  const windows: UsageWindow[] = []
  let start = localMidnight(timezone, todayWall - (count - 1) * DAY_MS)
  const from = start
  for (let i = 0; i < count; i++) {
    const nextWall = todayWall - (count - 2 - i) * DAY_MS
    const end = localMidnight(timezone, nextWall)
    windows.push({ start, end })
    start = end
  }
  return { unit: 'day', from, to: start, windows }
}

export function formatLocalDate(timezone: string, timestamp: number): string {
  const parts = localParts(timezone, timestamp)
  const year = String(parts.year)
  const month = String(parts.month).padStart(2, '0')
  const day = String(parts.day).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function buildUsageWindows(range: UsageRange, timezone: string, now: number): UsageWindows {
  if (range === '24h') {
    return hourlyWindows(timezone, now)
  }
  return dailyWindows(timezone, now, range)
}
