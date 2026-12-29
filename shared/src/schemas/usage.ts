import { z } from 'zod'

export const USAGE_ALL_SERVERS_ID = 'all'

export const UsageRangeSchema = z.enum(['24h', '7d', '30d', '90d'])
export type UsageRange = z.infer<typeof UsageRangeSchema>

export const UsageTokensSchema = z.object({
  input: z.number(),
  output: z.number(),
  reasoning: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
  total: z.number(),
})
export type UsageTokens = z.infer<typeof UsageTokensSchema>

export const UsageFiguresSchema = z.object({
  steps: z.number(),
  cost: z.number(),
  tokens: UsageTokensSchema,
})
export type UsageFigures = z.infer<typeof UsageFiguresSchema>

export const UsageModelSchema = UsageFiguresSchema.extend({
  providerId: z.string(),
  modelId: z.string(),
  name: z.string(),
  priced: z.boolean(),
})
export type UsageModel = z.infer<typeof UsageModelSchema>

export const UsageProviderSchema = UsageFiguresSchema.extend({
  providerId: z.string(),
  name: z.string(),
  priced: z.boolean(),
  models: z.array(UsageModelSchema),
})
export type UsageProvider = z.infer<typeof UsageProviderSchema>

export const UsageCacheSavingsSchema = z.object({
  usd: z.number().nullable(),
  multiplier: z.number().nullable(),
  unpricedShare: z.number(),
})
export type UsageCacheSavings = z.infer<typeof UsageCacheSavingsSchema>

export const UsageBucketSchema = z.object({
  start: z.number(),
  end: z.number(),
  steps: z.number(),
  cost: z.number(),
  tokens: z.number(),
  providers: z.array(
    z.object({
      providerId: z.string(),
      cost: z.number(),
      tokens: z.number(),
    }),
  ),
})
export type UsageBucket = z.infer<typeof UsageBucketSchema>

export const UsageFilterOptionSchema = z.object({
  providerId: z.string(),
  name: z.string(),
  models: z.array(
    z.object({
      modelId: z.string(),
      name: z.string(),
    }),
  ),
})
export type UsageFilterOption = z.infer<typeof UsageFilterOptionSchema>

export const UsageTotalsSchema = UsageFiguresSchema.extend({
  sessions: z.number().nullable(),
  subagents: z.number().nullable(),
  activeBuckets: z.number(),
  tokensPerActiveBucket: z.number().nullable(),
  unpricedTokenShare: z.number(),
  cacheSavings: UsageCacheSavingsSchema,
})
export type UsageTotals = z.infer<typeof UsageTotalsSchema>

export const UsageServerResultSchema = z.discriminatedUnion('status', [
  z.object({
    serverId: z.string(),
    name: z.string(),
    status: z.literal('available'),
  }),
  z.object({
    serverId: z.string(),
    name: z.string(),
    status: z.literal('unavailable'),
    reason: z.enum(['unreachable', 'timeout', 'unsupported', 'error']),
    message: z.string(),
  }),
])
export type UsageServerResult = z.infer<typeof UsageServerResultSchema>

export const UsageUnavailableSchema = z.object({
  status: z.literal('unavailable'),
  serverId: z.string(),
  servers: z.array(UsageServerResultSchema),
})
export type UsageUnavailable = z.infer<typeof UsageUnavailableSchema>

export const UsageReportSchema = z.object({
  status: z.literal('available'),
  serverId: z.string(),
  servers: z.array(UsageServerResultSchema),
  range: UsageRangeSchema,
  timezone: z.string(),
  bucketUnit: z.enum(['hour', 'day']),
  from: z.number(),
  to: z.number(),
  totals: UsageTotalsSchema,
  buckets: z.array(UsageBucketSchema),
  providers: z.array(UsageProviderSchema),
  other: UsageFiguresSchema.nullable(),
  filterOptions: z.array(UsageFilterOptionSchema),
})
export type UsageReport = z.infer<typeof UsageReportSchema>

export const UsageReportResponseSchema = z.discriminatedUnion('status', [UsageReportSchema, UsageUnavailableSchema])
export type UsageReportResponse = z.infer<typeof UsageReportResponseSchema>

export const SessionUsageSchema = z.object({
  status: z.literal('available'),
  serverId: z.string(),
  sessionId: z.string(),
  subagents: z.number(),
  cost: z.number(),
  tokens: UsageTokensSchema,
})
export type SessionUsage = z.infer<typeof SessionUsageSchema>

export const SessionUsageBreakdownSchema = z.object({
  status: z.literal('available'),
  serverId: z.string(),
  sessionId: z.string(),
  steps: z.number(),
  cacheSavings: UsageCacheSavingsSchema,
  unpricedTokenShare: z.number(),
  tokensPerSecond: z.number().nullable(),
  providers: z.array(UsageProviderSchema),
  other: UsageFiguresSchema.nullable(),
  truncated: z.boolean(),
})
export type SessionUsageBreakdown = z.infer<typeof SessionUsageBreakdownSchema>

export const SessionUsageResponseSchema = z.discriminatedUnion('status', [SessionUsageSchema, UsageUnavailableSchema])
export type SessionUsageResponse = z.infer<typeof SessionUsageResponseSchema>

export const SessionUsageBreakdownResponseSchema = z.discriminatedUnion('status', [SessionUsageBreakdownSchema, UsageUnavailableSchema])
export type SessionUsageBreakdownResponse = z.infer<typeof SessionUsageBreakdownResponseSchema>
