import type {
  SessionUsage,
  SessionUsageBreakdown,
  UsageBucket,
  UsageFigures,
  UsageFilterOption,
  UsageModel,
  UsageProvider,
  UsageReport,
  UsageServerResult,
  UsageTokens,
  UsageTotals,
} from '@opencode-manager/shared/schemas'

export function makeUsageTokens(overrides: Partial<UsageTokens> = {}): UsageTokens {
  return {
    input: 1000,
    output: 500,
    reasoning: 200,
    cacheRead: 2000,
    cacheWrite: 100,
    total: 3800,
    ...overrides,
  }
}

export function makeUsageFigures(overrides: Partial<UsageFigures> = {}): UsageFigures {
  return {
    steps: 4,
    cost: 1.25,
    tokens: makeUsageTokens(),
    ...overrides,
  }
}

export function makeUsageModel(overrides: Partial<UsageModel> = {}): UsageModel {
  return {
    providerId: 'anthropic',
    modelId: 'claude-sonnet',
    name: 'Claude Sonnet',
    priced: true,
    ...makeUsageFigures(),
    ...overrides,
  }
}

export function makeUsageProvider(overrides: Partial<UsageProvider> = {}): UsageProvider {
  return {
    providerId: 'anthropic',
    name: 'Anthropic',
    priced: true,
    ...makeUsageFigures(),
    models: [makeUsageModel()],
    ...overrides,
  }
}

export function makeUsageBucket(overrides: Partial<UsageBucket> = {}): UsageBucket {
  const start = overrides.start ?? Date.UTC(2026, 11, 21, 13, 0, 0)
  const end = overrides.end ?? start + 60 * 60 * 1000
  return {
    start,
    end,
    steps: 3,
    cost: 0.75,
    tokens: 1500,
    providers: [
      { providerId: 'anthropic', cost: 0.5, tokens: 1000 },
      { providerId: 'openai', cost: 0.25, tokens: 500 },
    ],
    ...overrides,
  }
}

export function makeUsageTotals(overrides: Partial<UsageTotals> = {}): UsageTotals {
  return {
    steps: 42,
    cost: 3.5,
    tokens: makeUsageTokens({
      input: 1000,
      output: 500,
      reasoning: 200,
      cacheRead: 2000,
      cacheWrite: 100,
      total: 3800,
    }),
    sessions: 5,
    subagents: 1,
    activeBuckets: 3,
    tokensPerActiveBucket: 1266,
    unpricedTokenShare: 0,
    cacheSavings: {
      usd: 2.1,
      multiplier: 1.8,
      unpricedShare: 0,
    },
    ...overrides,
  }
}

export interface UsageServerResultOverrides {
  serverId?: string
  name?: string
  status?: 'available' | 'unavailable'
  reason?: Extract<UsageServerResult, { status: 'unavailable' }>['reason']
  message?: string
}

export function makeUsageServerResult(overrides: UsageServerResultOverrides = {}): UsageServerResult {
  const serverId = overrides.serverId ?? 'local'
  const name = overrides.name ?? 'OC Manager'
  if (overrides.status === 'unavailable') {
    return {
      serverId,
      name,
      status: 'unavailable',
      reason: overrides.reason ?? 'unreachable',
      message: overrides.message ?? 'Unavailable',
    }
  }
  return {
    serverId,
    name,
    status: 'available',
  }
}

function defaultProviders(): UsageProvider[] {
  const anthropicModels = [
    makeUsageModel({
      providerId: 'anthropic',
      modelId: 'claude-sonnet',
      name: 'Claude Sonnet',
      steps: 30,
      cost: 2.5,
      tokens: makeUsageTokens({
        input: 800,
        output: 400,
        reasoning: 150,
        cacheRead: 1500,
        cacheWrite: 50,
        total: 2900,
      }),
    }),
    makeUsageModel({
      providerId: 'anthropic',
      modelId: 'claude-opus',
      name: 'Claude Opus',
      steps: 5,
      cost: 0.7,
      tokens: makeUsageTokens({
        input: 100,
        output: 50,
        reasoning: 30,
        cacheRead: 300,
        cacheWrite: 20,
        total: 500,
      }),
    }),
  ]
  const openaiModels = [
    makeUsageModel({
      providerId: 'openai',
      modelId: 'gpt-5',
      name: 'GPT-5',
      steps: 7,
      cost: 0.3,
      tokens: makeUsageTokens({
        input: 100,
        output: 50,
        reasoning: 20,
        cacheRead: 200,
        cacheWrite: 30,
        total: 400,
      }),
    }),
  ]
  return [
    makeUsageProvider({
      providerId: 'anthropic',
      name: 'Anthropic',
      steps: 35,
      cost: 3.2,
      tokens: makeUsageTokens({
        input: 900,
        output: 450,
        reasoning: 180,
        cacheRead: 1800,
        cacheWrite: 70,
        total: 3400,
      }),
      models: anthropicModels,
    }),
    makeUsageProvider({
      providerId: 'openai',
      name: 'OpenAI',
      steps: 7,
      cost: 0.3,
      tokens: makeUsageTokens({
        input: 100,
        output: 50,
        reasoning: 20,
        cacheRead: 200,
        cacheWrite: 30,
        total: 400,
      }),
      models: openaiModels,
    }),
  ]
}

function defaultBuckets(): UsageBucket[] {
  return [
    makeUsageBucket({
      start: Date.UTC(2026, 11, 21, 12, 0, 0),
      steps: 8,
      cost: 0.85,
      tokens: 800,
      providers: [
        { providerId: 'anthropic', cost: 0.8, tokens: 700 },
        { providerId: 'openai', cost: 0.05, tokens: 100 },
      ],
    }),
    makeUsageBucket({
      start: Date.UTC(2026, 11, 21, 13, 0, 0),
      steps: 14,
      cost: 1.2,
      tokens: 1350,
      providers: [
        { providerId: 'anthropic', cost: 1.1, tokens: 1200 },
        { providerId: 'openai', cost: 0.1, tokens: 150 },
      ],
    }),
    makeUsageBucket({
      start: Date.UTC(2026, 11, 21, 14, 0, 0),
      steps: 20,
      cost: 1.45,
      tokens: 1650,
      providers: [
        { providerId: 'anthropic', cost: 1.3, tokens: 1500 },
        { providerId: 'openai', cost: 0.15, tokens: 150 },
      ],
    }),
  ]
}

function filterOptionsFromProviders(providers: readonly UsageProvider[]): UsageFilterOption[] {
  return providers.map((provider) => ({
    providerId: provider.providerId,
    name: provider.name,
    models: provider.models.map((model) => ({
      modelId: model.modelId,
      name: model.name,
    })),
  }))
}

export function makeUsageReport(overrides: Partial<UsageReport> = {}): UsageReport {
  const providers = overrides.providers ?? defaultProviders()
  const buckets = overrides.buckets ?? defaultBuckets()
  const filterOptions = overrides.filterOptions ?? filterOptionsFromProviders(providers)
  return {
    status: 'available',
    serverId: 'local',
    servers: [makeUsageServerResult()],
    range: '24h',
    timezone: 'UTC',
    bucketUnit: 'hour',
    from: Date.UTC(2026, 11, 21, 12, 0, 0),
    to: Date.UTC(2026, 11, 21, 15, 0, 0),
    totals: makeUsageTotals(),
    other: null,
    ...overrides,
    buckets,
    providers,
    filterOptions,
  }
}

export function makeSessionUsage(overrides: Partial<SessionUsage> = {}): SessionUsage {
  return {
    status: 'available',
    serverId: 'local',
    sessionId: 'ses_1',
    subagents: 0,
    cost: 1.25,
    tokens: makeUsageTokens(),
    ...overrides,
  }
}

export function makeSessionUsageBreakdown(
  overrides: Partial<SessionUsageBreakdown> = {},
): SessionUsageBreakdown {
  return {
    status: 'available',
    serverId: 'local',
    sessionId: 'ses_1',
    steps: 42,
    cacheSavings: { usd: 2.1, multiplier: 1.8, unpricedShare: 0 },
    unpricedTokenShare: 0,
    tokensPerSecond: 64,
    providers: [makeUsageProvider()],
    other: null,
    truncated: false,
    ...overrides,
  }
}
