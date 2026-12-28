import type { ReactNode } from 'react'
import {
  USAGE_ALL_SERVERS_ID,
  type UsageRange,
  type UsageReportResponse,
  type UsageServerResult,
} from '@opencode-manager/shared/schemas'
import { ErrorBanner } from '@/components/ui/error-banner'
import { Button } from '@/components/ui/button'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { formatSessionCost } from '@/components/session/details/useSessionCost'
import { formatCompactTokens } from '@/lib/contextUsage'
import { getOpenCodeApiErrorMessage } from '@/lib/opencode-errors'
import { cn } from '@/lib/utils'
import type { UsageMetric } from '@/hooks/useUsagePreferences'
import { UsageBarChart } from './UsageBarChart'
import { UsageBreakdown } from './UsageBreakdown'
import { UsagePartialNotice } from './UsagePartialNotice'
import { UsageTotalsGrid } from './UsageTotalsGrid'
import { hasActiveUsageFilter, type UsageFilterSelection } from './usageFilterState'
import { formatCount, formatWholePercent, rangeEmptyTitle } from './usageFormat'

export interface UsageDashboardProps {
  metric: UsageMetric
  range: UsageRange
  onMetricChange: (metric: UsageMetric) => void
  onRangeChange: (range: UsageRange) => void
  report: UsageReportResponse | undefined
  isLoading: boolean
  isPlaceholderData: boolean
  isError: boolean
  error: unknown
  filter: UsageFilterSelection
  onResetFilter: () => void
  onRetry: () => void
}

const METRIC_OPTIONS = [
  { value: 'cost', label: 'Cost' },
  { value: 'tokens', label: 'Tokens' },
] as const

const RANGE_OPTIONS = [
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
  { value: '90d', label: '90d' },
] as const

function UsageDashboardSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="h-9 w-32 animate-pulse rounded-md bg-accent" />
        <div className="mt-2 h-4 w-40 animate-pulse rounded bg-accent" />
      </div>
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="min-h-12">
          <div className="h-6 w-36 animate-pulse rounded bg-accent" />
        </div>
        <div className="h-36 animate-pulse rounded-md bg-accent" />
      </div>
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="h-5 w-24 animate-pulse rounded bg-accent" />
        <div className="mt-3 flex flex-col gap-3">
          <div className="h-10 animate-pulse rounded bg-accent" />
          <div className="h-10 animate-pulse rounded bg-accent" />
        </div>
      </div>
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="h-5 w-20 animate-pulse rounded bg-accent" />
        <div className="mt-3 grid grid-cols-2 gap-3">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="h-10 animate-pulse rounded bg-accent" />
          ))}
        </div>
      </div>
    </div>
  )
}

function RetryButton({ onRetry }: { onRetry: () => void }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="self-start border-border bg-card"
      onClick={onRetry}
    >
      Try again
    </Button>
  )
}

export function UsageDashboard({
  metric,
  range,
  onMetricChange,
  onRangeChange,
  report,
  isLoading,
  isPlaceholderData,
  isError,
  error,
  filter,
  onResetFilter,
  onRetry,
}: UsageDashboardProps) {
  let body: ReactNode = null

  if (isError) {
    body = (
      <div className="flex flex-col gap-3">
        <ErrorBanner
          title="Usage unavailable"
          summary={getOpenCodeApiErrorMessage(error, 'Failed to load usage.')}
        />
        <RetryButton onRetry={onRetry} />
      </div>
    )
  } else if (report?.status === 'unavailable') {
    const summary = report.servers
      .map((server) => (server.status === 'unavailable' ? `${server.name}: ${server.message}` : server.name))
      .join(' · ')
    body = (
      <div className="flex flex-col gap-3">
        <ErrorBanner title="Usage unavailable" summary={summary} />
        <RetryButton onRetry={onRetry} />
      </div>
    )
  } else if (report?.status === 'available') {
    const missingServers = report.servers.filter(
      (server): server is Extract<UsageServerResult, { status: 'unavailable' }> =>
        server.status === 'unavailable',
    )
    const { totals } = report
    const empty = totals.steps === 0 && totals.tokens.total === 0
    const filtered = hasActiveUsageFilter(filter)
    const availableCount = report.servers.filter((server) => server.status === 'available').length
    const totalCount = report.servers.length
    const scopeSuffix = report.serverId === USAGE_ALL_SERVERS_ID
      ? availableCount === totalCount
        ? ` · ${totalCount} ${totalCount === 1 ? 'server' : 'servers'}`
        : ` · ${availableCount} of ${totalCount} ${totalCount === 1 ? 'server' : 'servers'}`
      : ''
    const baseSubtitle = filtered
      ? `${formatCount(totals.steps)} steps · filtered`
      : totals.sessions !== null
        ? `${formatCount(totals.sessions)} ${totals.sessions === 1 ? 'session' : 'sessions'}`
        : `${formatCount(totals.steps)} steps`
    const subtitle = `${baseSubtitle}${scopeSuffix}`
    const headline = metric === 'tokens'
      ? formatCompactTokens(totals.tokens.total)
      : totals.unpricedTokenShare === 1
        ? '—'
        : formatSessionCost(totals.cost)

    if (empty) {
      body = (
        <>
          {missingServers.length > 0 && (
            <UsagePartialNotice servers={missingServers} onRetry={onRetry} />
          )}
          <div className="rounded-xl border border-border bg-card p-6 text-center">
            {filtered ? (
              <div className="flex flex-col items-center gap-3">
                <p className="text-sm font-medium text-foreground">No usage matches this filter</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="border-border bg-card"
                  onClick={onResetFilter}
                >
                  Reset
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                <p className="text-sm font-medium text-foreground">{rangeEmptyTitle(range)}</p>
                <p className="text-sm text-muted-foreground">
                  Choose a longer range or start a session.
                </p>
              </div>
            )}
          </div>
        </>
      )
    } else {
      body = (
        <>
          <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
            <p className="text-3xl font-bold tabular-nums text-foreground">{headline}</p>
            <p className="text-sm text-muted-foreground">{subtitle}</p>
            {metric === 'cost' && totals.unpricedTokenShare > 0 && (
              <p className="text-xs text-muted-foreground">
                {`${formatWholePercent(totals.unpricedTokenShare)} of tokens come from models without a price, so spend and savings are partial.`}
              </p>
            )}
            {missingServers.length > 0 && (
              <UsagePartialNotice servers={missingServers} onRetry={onRetry} />
            )}
          </section>
          <UsageBarChart
            buckets={report.buckets}
            providers={report.providers}
            bucketUnit={report.bucketUnit}
            timezone={report.timezone}
            metric={metric}
          />
          <UsageBreakdown
            providers={report.providers}
            other={report.other}
            metric={metric}
            totals={report.totals}
          />
          <UsageTotalsGrid
            tokens={report.totals.tokens}
            summary={{
              tokensPerActiveBucket: report.totals.tokensPerActiveBucket,
              bucketUnit: report.bucketUnit,
              cacheSavings: report.totals.cacheSavings,
            }}
          />
        </>
      )
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <SegmentedControl
          label="Metric"
          name="usage-metric"
          value={metric}
          options={METRIC_OPTIONS}
          onChange={onMetricChange}
        />
        <SegmentedControl
          label="Range"
          name="usage-range"
          value={range}
          options={RANGE_OPTIONS}
          onChange={onRangeChange}
        />
      </div>
      {isLoading ? (
        <UsageDashboardSkeleton />
      ) : body === null ? null : (
        <div
          className={cn('flex flex-col gap-4', isPlaceholderData && 'opacity-60')}
          aria-busy={isPlaceholderData ? true : undefined}
        >
          {body}
        </div>
      )}
    </div>
  )
}
