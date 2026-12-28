import { useState, type KeyboardEvent } from 'react'
import type { UsageBucket, UsageProvider } from '@opencode-manager/shared/schemas'
import { formatCompactTokens } from '@/lib/contextUsage'
import { formatSessionCost } from '@/components/session/details/useSessionCost'
import { cn } from '@/lib/utils'
import type { UsageMetric } from '@/hooks/useUsagePreferences'
import { formatBucketLabel, providerColorClass } from './usageFormat'

export interface UsageBarChartProps {
  buckets: UsageBucket[]
  providers: UsageProvider[]
  bucketUnit: 'hour' | 'day'
  timezone: string
  metric: UsageMetric
}

function metricValue(bucket: UsageBucket, metric: UsageMetric): number {
  return metric === 'tokens' ? bucket.tokens : bucket.cost
}

function providerValue(provider: UsageBucket['providers'][number], metric: UsageMetric): number {
  return metric === 'tokens' ? provider.tokens : provider.cost
}

function tooltipText(bucket: UsageBucket, bucketUnit: 'hour' | 'day', timezone: string): string {
  return `${formatBucketLabel(bucket.start, bucketUnit, timezone)} · ${formatCompactTokens(bucket.tokens)} tokens · ${formatSessionCost(bucket.cost)}`
}

export function UsageBarChart({ buckets, providers, bucketUnit, timezone, metric }: UsageBarChartProps) {
  const [selectedIndex, setSelectedIndex] = useState(() => Math.max(0, buckets.length - 1))

  if (buckets.length === 0) return null

  const activeIndex = Math.max(0, Math.min(selectedIndex, buckets.length - 1))
  const activeBucket = buckets[activeIndex]
  const maxValue = Math.max(0, ...buckets.map((bucket) => metricValue(bucket, metric)))
  const providerRanks = new Map<string, number>(
    providers.map((provider, rank): [string, number] => [provider.providerId, rank]),
  )
  const activeTooltipText = tooltipText(activeBucket, bucketUnit, timezone)

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    let nextIndex: number | null = null
    if (event.key === 'ArrowLeft') nextIndex = Math.max(0, activeIndex - 1)
    else if (event.key === 'ArrowRight') nextIndex = Math.min(buckets.length - 1, activeIndex + 1)
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = buckets.length - 1
    if (nextIndex === null) return
    event.preventDefault()
    setSelectedIndex(nextIndex)
  }

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="min-h-12">
        <div className="inline-flex max-w-full items-center rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md">
          {activeTooltipText}
        </div>
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Usage chart"
        aria-valuemin={0}
        aria-valuemax={buckets.length - 1}
        aria-valuenow={activeIndex}
        aria-valuetext={activeTooltipText}
        onKeyDown={handleKeyDown}
        className={cn(
          'flex h-36 items-end rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          buckets.length > 31 ? 'gap-px' : 'gap-1',
        )}
      >
        {buckets.map((bucket, index) => {
          const value = metricValue(bucket, metric)
          const heightPercent = maxValue > 0 && value > 0
            ? Math.max(2, (value / maxValue) * 100)
            : 0
          const providerSum = bucket.providers.reduce((sum, provider) => {
            const segmentValue = providerValue(provider, metric)
            return segmentValue > 0 ? sum + segmentValue : sum
          }, 0)
          const remainder = value - providerSum
          const drawnRemainder = remainder > 1e-9
          const drawnTotal = providerSum + (drawnRemainder ? remainder : 0)
          return (
            <div
              key={bucket.start}
              data-usage-bar-index={index}
              className="flex h-full min-w-0 flex-1 cursor-pointer items-end"
              onMouseEnter={() => setSelectedIndex(index)}
              onPointerDown={() => setSelectedIndex(index)}
              onClick={() => setSelectedIndex(index)}
            >
              <div
                className="flex w-full flex-col-reverse overflow-hidden rounded-t-sm"
                style={{ height: `${heightPercent}%` }}
              >
                {bucket.providers.map((provider, segmentIndex) => {
                  const segmentValue = providerValue(provider, metric)
                  if (segmentValue <= 0) return null
                  const rank = providerRanks.get(provider.providerId) ?? 999
                  return (
                    <div
                      key={`${provider.providerId}-${segmentIndex}`}
                      data-usage-bar-segment={provider.providerId}
                      className={cn('min-h-0 w-full', providerColorClass(rank))}
                      style={{ flexGrow: segmentValue / drawnTotal, flexBasis: 0 }}
                    />
                  )
                })}
                {drawnRemainder && (
                  <div
                    data-usage-bar-segment="other"
                    className="min-h-0 w-full bg-muted-foreground"
                    style={{ flexGrow: remainder / drawnTotal, flexBasis: 0 }}
                  />
                )}
              </div>
            </div>
          )
        })}
      </div>
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{formatBucketLabel(buckets[0].start, bucketUnit, timezone)}</span>
        <span>{formatBucketLabel(buckets[buckets.length - 1].start, bucketUnit, timezone)}</span>
      </div>
    </div>
  )
}
