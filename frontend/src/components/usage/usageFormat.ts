import type { UsageRange, UsageServerResult } from '@opencode-manager/shared/schemas'

const countFormatter = new Intl.NumberFormat('en-US')
const RANGE_EMPTY_TITLES: Record<UsageRange, string> = {
  '24h': 'No usage in the last 24 hours',
  '7d': 'No usage in the last 7 days',
  '30d': 'No usage in the last 30 days',
  '90d': 'No usage in the last 90 days',
}

export function formatCount(value: number): string {
  return countFormatter.format(value)
}

export function formatSteps(count: number): string {
  return `${formatCount(count)} ${count === 1 ? 'step' : 'steps'}`
}

export function formatPercent(share: number): string {
  if (share > 0 && share < 0.001) return '<0.1%'
  return `${(share * 100).toFixed(1)}%`
}

export function formatWholePercent(share: number): string {
  if (share >= 1) return '100%'
  const rounded = Math.round(share * 100)
  if (share > 0 && rounded === 0) return '<1%'
  return `${rounded}%`
}

export function formatMultiplier(multiplier: number): string {
  return `${multiplier.toFixed(1)}x`
}

export function formatBucketLabel(timestamp: number, bucketUnit: 'hour' | 'day', timezone: string): string {
  const options: Intl.DateTimeFormatOptions = bucketUnit === 'hour'
    ? { hour: 'numeric', timeZone: timezone }
    : { month: 'short', day: 'numeric', timeZone: timezone }
  return new Intl.DateTimeFormat('en-US', options).format(timestamp)
}

export function unavailableSummary(servers: readonly UsageServerResult[]): string {
  return servers
    .map((server) => (server.status === 'unavailable' ? server.message : server.name))
    .join(' ')
}

export function providerColorClass(rank: number): string {
  if (rank === 0) return 'bg-highlight'
  if (rank === 1) return 'bg-info'
  if (rank === 2) return 'bg-success'
  if (rank === 3) return 'bg-warning'
  return 'bg-muted-foreground'
}

export function rangeEmptyTitle(range: UsageRange): string {
  return RANGE_EMPTY_TITLES[range]
}
