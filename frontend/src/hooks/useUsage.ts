import { useQuery } from '@tanstack/react-query'
import type { UsageRange, UsageReportResponse } from '@opencode-manager/shared/schemas'
import { getUsageReport, type UsageReportFilter } from '@/api/usage'
import { serverScopedKey } from '@/lib/serverScope'

const EMPTY_FILTER: UsageReportFilter = { providers: [], models: [] }

export interface UseUsageReportOptions {
  range: UsageRange
  filter?: UsageReportFilter
  serverId: string
  enabled?: boolean
}

export interface UseUsageReportResult {
  report: UsageReportResponse | undefined
  isLoading: boolean
  isFetching: boolean
  isPlaceholderData: boolean
  isError: boolean
  error: unknown
  refetch: () => Promise<void>
}

function currentTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

export function useUsageReport({
  range,
  filter = EMPTY_FILTER,
  serverId,
  enabled = true,
}: UseUsageReportOptions): UseUsageReportResult {
  const timezone = currentTimezone()
  const query = useQuery<UsageReportResponse>({
    queryKey: serverScopedKey(['usage', 'report', range, timezone, filter], serverId),
    queryFn: () => getUsageReport({ range, timezone, serverId, filter }),
    enabled,
    staleTime: 60_000,
    retry: false,
    placeholderData: (previousData) =>
      previousData !== undefined && previousData.serverId === serverId ? previousData : undefined,
  })

  return {
    report: query.data,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    isPlaceholderData: query.isPlaceholderData,
    isError: query.isError,
    error: query.error,
    refetch: async () => {
      await query.refetch()
    },
  }
}
