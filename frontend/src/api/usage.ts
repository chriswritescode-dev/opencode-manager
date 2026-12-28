import { formatOpenCodeModelRef, type ModelRef } from '@opencode-manager/shared/opencode'
import {
  UsageReportResponseSchema,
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
