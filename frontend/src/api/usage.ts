import { formatOpenCodeModelRef, type ModelRef } from '@opencode-manager/shared/opencode'
import {
  SessionUsageBreakdownResponseSchema,
  SessionUsageResponseSchema,
  UsageReportResponseSchema,
  type SessionUsageBreakdownResponse,
  type SessionUsageResponse,
  type UsageRange,
  type UsageReportResponse,
} from '@opencode-manager/shared/schemas'
import { fetchWrapper } from './fetchWrapper'

export interface UsageReportFilter {
  providers: readonly string[]
  models: readonly ModelRef[]
}

export interface UsageReportRequest {
  range: UsageRange
  timezone: string
  serverId: string
  filter?: UsageReportFilter
}

export async function getUsageReport(request: UsageReportRequest): Promise<UsageReportResponse> {
  const params = new URLSearchParams()
  params.set('range', request.range)
  params.set('timezone', request.timezone)
  params.set('serverId', request.serverId)
  if (request.filter) {
    request.filter.providers.forEach((provider) => {
      params.append('provider', provider)
    })
    request.filter.models.forEach((model) => {
      params.append('model', formatOpenCodeModelRef(model))
    })
  }
  return fetchWrapper(`/api/usage?${params.toString()}`, UsageReportResponseSchema, { timeout: 60_000 })
}

export async function getSessionUsage(
  sessionId: string,
  serverId: string,
): Promise<SessionUsageResponse> {
  const params = new URLSearchParams()
  params.set('serverId', serverId)
  return fetchWrapper(
    `/api/usage/sessions/${encodeURIComponent(sessionId)}?${params.toString()}`,
    SessionUsageResponseSchema,
    { timeout: 60_000 },
  )
}

export async function getSessionUsageBreakdown(
  sessionId: string,
  serverId: string,
): Promise<SessionUsageBreakdownResponse> {
  const params = new URLSearchParams()
  params.set('serverId', serverId)
  return fetchWrapper(
    `/api/usage/sessions/${encodeURIComponent(sessionId)}/breakdown?${params.toString()}`,
    SessionUsageBreakdownResponseSchema,
    { timeout: 60_000 },
  )
}
