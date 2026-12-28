import { useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import type {
  UsageCacheSavings,
  UsageServerResult,
} from '@opencode-manager/shared/schemas'
import { useOpenCodeServerId } from '@/contexts/opencode-server-context'
import { useSessionUsage, useSessionUsageBreakdown } from '@/hooks/useUsage'
import { formatCompactTokens } from '@/lib/contextUsage'
import { getOpenCodeApiErrorMessage } from '@/lib/opencode-errors'
import { cn } from '@/lib/utils'
import { formatSessionCost } from '@/components/session/details/useSessionCost'
import { Button } from '@/components/ui/button'
import { ErrorBanner } from '@/components/ui/error-banner'
import { UsageModelRow, UsageOtherRow } from './UsageBreakdown'
import { UsageTotalsGrid } from './UsageTotalsGrid'
import { formatCount, formatMultiplier, formatWholePercent } from './usageFormat'

export interface SessionUsageContentProps {
  sessionId: string
}

interface StatItem {
  label: string
  value: string
  subtitle?: string
}

function unavailableSummary(servers: readonly UsageServerResult[]): string {
  return servers
    .map((server) => (server.status === 'unavailable' ? `${server.name}: ${server.message}` : server.name))
    .join(' · ')
}

function cacheSavingsItem(cacheSavings: UsageCacheSavings): StatItem {
  const value = cacheSavings.usd === null
    ? '—'
    : cacheSavings.multiplier !== null
      ? formatMultiplier(cacheSavings.multiplier)
      : '—'
  const subtitle = cacheSavings.usd === null
    ? 'No prices for cached models'
    : cacheSavings.unpricedShare > 0
      ? `Excludes ${formatWholePercent(cacheSavings.unpricedShare)} unpriced`
      : undefined
  return { label: 'Cache savings', value, subtitle }
}

function StatCell({ label, value, subtitle }: StatItem) {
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

function SessionUsageSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="h-9 w-32 animate-pulse rounded-md bg-accent" />
        <div className="mt-2 h-4 w-40 animate-pulse rounded bg-accent" />
      </div>
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="h-5 w-20 animate-pulse rounded bg-accent" />
        <div className="mt-3 grid grid-cols-2 gap-3">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="h-10 animate-pulse rounded bg-accent" />
          ))}
        </div>
      </div>
    </div>
  )
}

function SessionUsageDetailsSkeleton() {
  return (
    <div aria-busy="true" className="rounded-xl border border-border bg-card p-4">
      <div className="h-5 w-24 animate-pulse rounded bg-accent" />
      <div className="mt-3 flex flex-col gap-3">
        <div className="h-10 animate-pulse rounded bg-accent" />
        <div className="h-10 animate-pulse rounded bg-accent" />
      </div>
    </div>
  )
}

function SessionUsageUnavailable({
  servers,
  onRetry,
}: {
  servers: readonly UsageServerResult[]
  onRetry: () => void
}) {
  return (
    <div className="flex flex-col gap-3">
      <ErrorBanner title="Usage unavailable" summary={unavailableSummary(servers)} />
      <RetryButton onRetry={onRetry} />
    </div>
  )
}

export function SessionUsageContent({ sessionId }: SessionUsageContentProps) {
  const serverId = useOpenCodeServerId()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const {
    usage,
    isLoading,
    isError,
    error,
    refetch: refetchUsage,
  } = useSessionUsage(sessionId, serverId)
  const {
    breakdown,
    isLoading: breakdownIsLoading,
    isError: breakdownIsError,
    error: breakdownError,
    refetch: refetchBreakdown,
  } = useSessionUsageBreakdown(sessionId, serverId, { enabled: detailsOpen })

  const availableBreakdown = breakdown?.status === 'available' ? breakdown : undefined

  let content: ReactNode = null

  if (isLoading) {
    content = <SessionUsageSkeleton />
  } else if (isError) {
    content = (
      <div className="flex flex-col gap-3">
        <ErrorBanner
          title="Usage unavailable"
          summary={getOpenCodeApiErrorMessage(error, 'Failed to load session usage.')}
        />
        <RetryButton
          onRetry={() => {
            void refetchUsage()
          }}
        />
      </div>
    )
  } else if (usage?.status === 'unavailable') {
    content = (
      <SessionUsageUnavailable
        servers={usage.servers}
        onRetry={() => {
          void refetchUsage()
        }}
      />
    )
  } else if (usage?.status === 'available') {
    if (usage.tokens.total === 0 && usage.cost === 0) {
      content = (
        <div className="rounded-xl border border-border bg-card p-6 text-center">
          <p className="text-sm font-medium text-foreground">No usage in this session yet</p>
        </div>
      )
    } else {
      const subagentSuffix = usage.subagents > 0
        ? ` · includes ${usage.subagents} ${usage.subagents === 1 ? 'subagent' : 'subagents'}`
        : ''
      const subtitle = `${formatCompactTokens(usage.tokens.total)} tokens${subagentSuffix}`
      const spend = availableBreakdown?.unpricedTokenShare === 1
        ? '—'
        : formatSessionCost(usage.cost)

      let detailsBody: ReactNode = null

      if (detailsOpen) {
        if (breakdownIsLoading) {
          detailsBody = <SessionUsageDetailsSkeleton />
        } else if (breakdownIsError) {
          detailsBody = (
            <div className="flex flex-col gap-3">
              <ErrorBanner
                title="Usage unavailable"
                summary={getOpenCodeApiErrorMessage(breakdownError, 'Details could not be loaded.')}
              />
              <RetryButton
                onRetry={() => {
                  void refetchBreakdown()
                }}
              />
            </div>
          )
        } else if (breakdown?.status === 'unavailable') {
          detailsBody = (
            <SessionUsageUnavailable
              servers={breakdown.servers}
              onRetry={() => {
                void refetchBreakdown()
              }}
            />
          )
        } else if (availableBreakdown !== undefined) {
          detailsBody = (
            <section
              aria-label="Session usage details"
              className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4"
            >
              <div className="grid grid-cols-3 gap-3">
                <StatCell {...cacheSavingsItem(availableBreakdown.cacheSavings)} />
                <StatCell
                  label="Speed"
                  value={availableBreakdown.tokensPerSecond === null
                    ? '—'
                    : `${Math.round(availableBreakdown.tokensPerSecond)} tokens/s`}
                />
                <StatCell label="Steps" value={formatCount(availableBreakdown.steps)} />
              </div>
              <div className="flex flex-col gap-1">
                <h3 className="text-sm font-semibold text-foreground">Models</h3>
                <div className="flex flex-col">
                  {availableBreakdown.providers
                    .flatMap((provider) => provider.models)
                    .map((model) => (
                      <UsageModelRow
                        key={`${model.providerId}-${model.modelId}`}
                        model={model}
                        metric="cost"
                        totals={{
                          steps: availableBreakdown.steps,
                          cost: usage.cost,
                          tokens: usage.tokens,
                        }}
                      />
                    ))}
                  {availableBreakdown.other !== null && (
                    <UsageOtherRow
                      other={availableBreakdown.other}
                      metric="cost"
                      totals={{
                        steps: availableBreakdown.steps,
                        cost: usage.cost,
                        tokens: usage.tokens,
                      }}
                    />
                  )}
                </div>
                {availableBreakdown.truncated && (
                  <p className="text-xs text-muted-foreground">
                    Models, savings and speed cover at most 5,000 steps.
                  </p>
                )}
              </div>
            </section>
          )
        }
      }

      content = (
        <div className="flex flex-col gap-3">
          <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
            <p className="text-3xl font-bold tabular-nums text-foreground">{spend}</p>
            <p className="text-sm text-muted-foreground">{subtitle}</p>
            {availableBreakdown !== undefined && availableBreakdown.unpricedTokenShare > 0 && (
              <p className="text-xs text-muted-foreground">
                {`${formatWholePercent(availableBreakdown.unpricedTokenShare)} of tokens come from models without a price, so spend and savings are partial.`}
              </p>
            )}
          </section>
          <UsageTotalsGrid tokens={usage.tokens} />
          <button
            type="button"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((open) => !open)}
            className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-3 text-left text-sm font-semibold text-foreground transition-colors hover:bg-accent"
          >
            <span>Details</span>
            <ChevronRight
              className={cn(
                'h-4 w-4 shrink-0 text-muted-foreground transition-transform',
                detailsOpen && 'rotate-90',
              )}
              aria-hidden="true"
            />
          </button>
          {detailsBody}
        </div>
      )
    }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3">
      {content}
    </div>
  )
}
