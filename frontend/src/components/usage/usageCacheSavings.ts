import type { UsageCacheSavings } from '@opencode-manager/shared/schemas'
import { formatSessionCost } from '@/components/session/details/useSessionCost'
import { formatMultiplier, formatWholePercent } from './usageFormat'
import type { UsageStatItem } from './UsageStatCell'

export function cacheSavingsItem(cacheSavings: UsageCacheSavings): UsageStatItem {
  if (cacheSavings.usd === null) {
    return { label: 'Cache savings', value: '—', subtitle: 'No prices for cached models' }
  }
  const subtitleParts: string[] = []
  if (cacheSavings.multiplier !== null) {
    subtitleParts.push(formatMultiplier(cacheSavings.multiplier))
  }
  if (cacheSavings.unpricedShare > 0) {
    subtitleParts.push(`Excludes ${formatWholePercent(cacheSavings.unpricedShare)} unpriced`)
  }
  return {
    label: 'Cache savings',
    value: formatSessionCost(cacheSavings.usd),
    subtitle: subtitleParts.length > 0 ? subtitleParts.join(' · ') : undefined,
  }
}
