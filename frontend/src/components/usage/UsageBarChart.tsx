import { useState, type KeyboardEvent, type PointerEvent } from 'react'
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

function bucketPeriod(bucket: UsageBucket, bucketUnit: 'hour' | 'day', timezone: string): string {
  if (bucketUnit === 'hour') {
    return `${formatBucketLabel(bucket.start, 'hour', timezone)} – ${formatBucketLabel(bucket.end, 'hour', timezone)}`
  }
  return formatBucketLabel(bucket.start, 'day', timezone)
}

function bucketAmount(bucket: UsageBucket): string {
  return `${formatCompactTokens(bucket.tokens)} tokens · ${formatSessionCost(bucket.cost)}`
}

function tooltipText(bucket: UsageBucket, bucketUnit: 'hour' | 'day', timezone: string): string {
  return `${bucketPeriod(bucket, bucketUnit, timezone)} · ${bucketAmount(bucket)}`
}

export function UsageBarChart({ buckets, providers, bucketUnit, timezone, metric }: UsageBarChartProps) {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)

  if (buckets.length === 0) return null

  const lastIndex = buckets.length - 1
  const activeIndex = selectedIndex === null ? null : Math.max(0, Math.min(selectedIndex, lastIndex))
  const activeBucket = activeIndex === null ? null : buckets[activeIndex]
  const describedBucket = buckets[activeIndex ?? lastIndex]
  const maxValue = Math.max(0, ...buckets.map((bucket) => metricValue(bucket, metric)))
  const providerRanks = new Map<string, number>(
    providers.map((provider, rank): [string, number] => [provider.providerId, rank]),
  )
  const describedTooltipText = tooltipText(describedBucket, bucketUnit, timezone)
  const centerPercent = activeIndex === null ? 0 : ((activeIndex + 0.5) / buckets.length) * 100

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const baseIndex = activeIndex ?? lastIndex
    let nextIndex: number | null = null
    if (event.key === 'ArrowLeft') nextIndex = Math.max(0, baseIndex - 1)
    else if (event.key === 'ArrowRight') nextIndex = Math.min(lastIndex, baseIndex + 1)
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = lastIndex
    if (nextIndex === null) return
    event.preventDefault()
    setSelectedIndex(nextIndex)
  }

  const handlePointerLeave = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse') setSelectedIndex(null)
  }

  return (
    <div onPointerLeave={handlePointerLeave}>
      <div className="relative min-h-12">
        {activeBucket !== null && (
          <div
            data-usage-tooltip
            className="absolute bottom-0 max-w-full whitespace-nowrap rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md"
            style={{ left: `${centerPercent}%`, transform: `translateX(-${centerPercent}%)` }}
          >
            <div className="font-medium">{bucketPeriod(activeBucket, bucketUnit, timezone)}</div>
            <div className="text-muted-foreground">{bucketAmount(activeBucket)}</div>
          </div>
        )}
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Usage chart"
        aria-valuemin={0}
        aria-valuemax={lastIndex}
        aria-valuenow={activeIndex ?? lastIndex}
        aria-valuetext={describedTooltipText}
        onKeyDown={handleKeyDown}
        onBlur={() => setSelectedIndex(null)}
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
          const segments = bucket.providers
            .map((provider, segmentIndex) => ({
              provider,
              segmentIndex,
              value: providerValue(provider, metric),
              rank: providerRanks.get(provider.providerId),
            }))
            .filter((segment) => segment.value > 0)
            .sort((left, right) => {
              if (left.rank !== undefined && right.rank !== undefined) {
                return left.rank - right.rank || left.segmentIndex - right.segmentIndex
              }
              if (left.rank !== undefined) return -1
              if (right.rank !== undefined) return 1
              return left.segmentIndex - right.segmentIndex
            })
          const providerSum = segments.reduce((sum, segment) => sum + segment.value, 0)
          const remainder = value - providerSum
          const drawnRemainder = remainder > 1e-9
          const drawnTotal = providerSum + (drawnRemainder ? remainder : 0)
          return (
            <div
              key={bucket.start}
              data-usage-bar-index={index}
              className={cn(
                'flex h-full min-w-0 flex-1 cursor-pointer items-end',
                activeIndex !== null && activeIndex !== index && 'opacity-60',
              )}
              onMouseEnter={() => setSelectedIndex(index)}
              onPointerDown={() => setSelectedIndex(index)}
              onClick={() => setSelectedIndex(index)}
            >
              <div
                className="flex w-full flex-col-reverse overflow-hidden rounded-t-sm"
                style={{ height: `${heightPercent}%` }}
              >
                {segments.map((segment) => (
                  <div
                    key={`${segment.provider.providerId}-${segment.segmentIndex}`}
                    data-usage-bar-segment={segment.provider.providerId}
                    className={cn('min-h-0 w-full', providerColorClass(segment.rank ?? 999))}
                    style={{ flexGrow: segment.value / drawnTotal, flexBasis: 0 }}
                  />
                ))}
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
        <span>{formatBucketLabel(buckets[lastIndex].start, bucketUnit, timezone)}</span>
      </div>
    </div>
  )
}
