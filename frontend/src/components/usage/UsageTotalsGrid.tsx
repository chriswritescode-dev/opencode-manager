import type { UsageTotals } from '@opencode-manager/shared/schemas'
import { formatCompactTokens } from '@/lib/contextUsage'
import { formatMultiplier, formatWholePercent } from './usageFormat'

export interface UsageTotalsGridProps {
  totals: UsageTotals
  bucketUnit: 'hour' | 'day'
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

export function UsageTotalsGrid({ totals, bucketUnit }: UsageTotalsGridProps) {
  const processedValue = totals.tokensPerActiveBucket === null
    ? '—'
    : `${formatCompactTokens(totals.tokensPerActiveBucket)} per active ${bucketUnit}`

  const cacheSavings = totals.cacheSavings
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

  const items: TotalsItem[] = [
    { label: 'Processed tokens', value: processedValue },
    { label: 'Cache savings', value: cacheSavingsValue, subtitle: cacheSavingsSubtitle },
    {
      label: 'Cached input',
      value: formatCompactTokens(totals.tokens.cacheRead),
      subtitle: totals.tokens.cacheWrite > 0
        ? `${formatCompactTokens(totals.tokens.cacheWrite)} written`
        : undefined,
    },
    { label: 'Uncached input', value: formatCompactTokens(totals.tokens.input) },
    { label: 'Output', value: formatCompactTokens(totals.tokens.output) },
    { label: 'Reasoning', value: formatCompactTokens(totals.tokens.reasoning) },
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
