import type { UsageCacheSavings, UsageTokens } from '@opencode-manager/shared/schemas'
import { formatCompactTokens } from '@/lib/contextUsage'
import { formatMultiplier, formatWholePercent } from './usageFormat'

export interface UsageTotalsSummary {
  tokensPerActiveBucket: number | null
  bucketUnit: 'hour' | 'day'
  cacheSavings: UsageCacheSavings
}

export interface UsageTotalsGridProps {
  tokens: UsageTokens
  summary?: UsageTotalsSummary
}

interface TotalsItem {
  label: string
  value: string
  subtitle?: string
}

function TotalsCell({ label, value, subtitle }: TotalsItem) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-sm font-semibold text-foreground tabular-nums break-words">{value}</div>
      {subtitle !== undefined && (
        <div className="text-xs text-muted-foreground">{subtitle}</div>
      )}
    </div>
  )
}

export function UsageTotalsGrid({ tokens, summary }: UsageTotalsGridProps) {
  const summaryItems: TotalsItem[] = []

  if (summary !== undefined) {
    const processedValue = summary.tokensPerActiveBucket === null
      ? '—'
      : `${formatCompactTokens(summary.tokensPerActiveBucket)} per active ${summary.bucketUnit}`

    const cacheSavings = summary.cacheSavings
    const cacheSavingsValue = cacheSavings.usd === null
      ? '—'
      : cacheSavings.multiplier !== null
        ? formatMultiplier(cacheSavings.multiplier)
        : '—'
    const cacheSavingsSubtitle = cacheSavings.usd === null
      ? 'No prices for cached models'
      : cacheSavings.unpricedShare > 0
        ? `Excludes ${formatWholePercent(cacheSavings.unpricedShare)} unpriced`
        : undefined

    summaryItems.push(
      { label: 'Processed tokens', value: processedValue },
      { label: 'Cache savings', value: cacheSavingsValue, subtitle: cacheSavingsSubtitle },
    )
  }

  const items: TotalsItem[] = [
    ...summaryItems,
    {
      label: 'Cached input',
      value: formatCompactTokens(tokens.cacheRead),
      subtitle: tokens.cacheWrite > 0
        ? `${formatCompactTokens(tokens.cacheWrite)} written`
        : undefined,
    },
    { label: 'Uncached input', value: formatCompactTokens(tokens.input) },
    { label: 'Output', value: formatCompactTokens(tokens.output) },
    { label: 'Reasoning', value: formatCompactTokens(tokens.reasoning) },
  ]

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <h3 className="text-sm font-semibold text-foreground">Totals</h3>
      <div className="mt-3 grid grid-cols-2 gap-3">
        {items.map((item) => (
          <TotalsCell key={item.label} {...item} />
        ))}
      </div>
    </div>
  )
}
