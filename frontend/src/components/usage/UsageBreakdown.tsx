import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import type { UsageFigures, UsageModel, UsageProvider } from '@opencode-manager/shared/schemas'
import { formatCompactTokens } from '@/lib/contextUsage'
import { formatSessionCost } from '@/components/session/details/useSessionCost'
import { cn } from '@/lib/utils'
import type { UsageMetric } from '@/hooks/useUsagePreferences'
import { formatCount, formatPercent, providerColorClass } from './usageFormat'

export interface UsageBreakdownProps {
  providers: UsageProvider[]
  other: UsageFigures | null
  metric: UsageMetric
  totals: UsageFigures
}

interface FigureDisplay {
  meta: string
  activeValue: string
  otherValue: string
}

function displayFigures(figures: UsageFigures, priced: boolean, metric: UsageMetric, totals: UsageFigures): FigureDisplay {
  const tokenValue = formatCompactTokens(figures.tokens.total)
  const costValue = priced ? formatSessionCost(figures.cost) : '—'
  const activeIsCost = metric === 'cost'
  const shareBase = activeIsCost ? totals.cost : totals.tokens.total
  const shareValue = activeIsCost ? figures.cost : figures.tokens.total
  const share = shareBase > 0 ? shareValue / shareBase : 0
  const meta = activeIsCost && !priced
    ? `No price · ${formatCount(figures.steps)} steps`
    : `${formatPercent(share)} · ${formatCount(figures.steps)} steps`
  return {
    meta,
    activeValue: activeIsCost ? costValue : tokenValue,
    otherValue: activeIsCost ? tokenValue : costValue,
  }
}

function MetricStack({ activeValue, otherValue }: { activeValue: string; otherValue: string }) {
  return (
    <span className="flex shrink-0 flex-col items-end text-right">
      <span className="text-sm font-semibold text-foreground tabular-nums">{activeValue}</span>
      <span className="text-xs text-muted-foreground tabular-nums">{otherValue}</span>
    </span>
  )
}

export interface UsageModelRowProps {
  model: UsageModel
  metric: UsageMetric
  totals: UsageFigures
  className?: string
  trailing?: ReactNode
}

export function UsageModelRow({ model, metric, totals, className, trailing }: UsageModelRowProps) {
  const modelFigures = displayFigures(model, model.priced, metric, totals)
  return (
    <div className={cn('flex min-h-9 items-center gap-2 px-1', className)}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-foreground">{model.name}</span>
        <span className="block truncate text-xs text-muted-foreground">{modelFigures.meta}</span>
      </span>
      <MetricStack activeValue={modelFigures.activeValue} otherValue={modelFigures.otherValue} />
      {trailing}
    </div>
  )
}

export interface UsageOtherRowProps {
  other: UsageFigures
  metric: UsageMetric
  totals: UsageFigures
}

export function UsageOtherRow({ other, metric, totals }: UsageOtherRowProps) {
  const otherFigures = displayFigures(other, other.cost > 0, metric, totals)
  return (
    <div className="flex min-h-11 items-center gap-2 px-1">
      <span className="h-2 w-2 shrink-0 rounded-full bg-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">Other</span>
        <span className="block truncate text-xs text-muted-foreground">{otherFigures.meta}</span>
      </span>
      <MetricStack activeValue={otherFigures.activeValue} otherValue={otherFigures.otherValue} />
    </div>
  )
}

export function UsageBreakdown({ providers, other, metric, totals }: UsageBreakdownProps) {
  const [expandedProviderId, setExpandedProviderId] = useState<string | null>(null)

  return (
    <section aria-label="Breakdown" className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-col">
        {providers.map((provider, rank) => {
          const expanded = expandedProviderId === provider.providerId
          const figures = displayFigures(provider, provider.priced, metric, totals)
          return (
            <div key={provider.providerId}>
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpandedProviderId(expanded ? null : provider.providerId)}
                className="flex min-h-11 w-full items-center gap-2 rounded-md px-1 text-left hover:bg-accent"
              >
                <span
                  className={cn('h-2 w-2 shrink-0 rounded-full', providerColorClass(rank))}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-foreground">{provider.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{figures.meta}</span>
                </span>
                <MetricStack activeValue={figures.activeValue} otherValue={figures.otherValue} />
                <ChevronDown
                  className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', expanded && 'rotate-180')}
                  aria-hidden="true"
                />
              </button>
              {expanded && (
                <div className="flex flex-col">
                  {provider.models.map((model) => (
                    <UsageModelRow
                      key={`${model.providerId}-${model.modelId}`}
                      model={model}
                      metric={metric}
                      totals={totals}
                      className="pl-6 pr-1"
                      trailing={<span className="h-4 w-4 shrink-0" aria-hidden="true" />}
                    />
                  ))}
                </div>
              )}
            </div>
          )
        })}
        {other !== null && <UsageOtherRow other={other} metric={metric} totals={totals} />}
      </div>
    </section>
  )
}
