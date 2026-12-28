import { describe, expect, it } from 'vitest'
import type { ModelInfo, ProviderInfo, SessionStatsModelUsage, TokenUsageInfo } from '@opencode-manager/shared/opencode'
import type { UsageFigures, UsageProvider } from '@opencode-manager/shared/schemas'
import { modelInfo } from '../../helpers/stub-opencode-client'
import {
  calculateCacheSavings,
  createUsageCatalog,
  emptyUsageFigures,
  matchesUsageFilter,
  remainderFigures,
  summarizeModels,
  type UsageSource,
} from '../../../src/services/usage/aggregate'

function providerFixture(overrides: Partial<ProviderInfo> = {}): ProviderInfo {
  const provider: ProviderInfo & { variables: Record<string, string> } = {
    id: 'openai',
    name: 'OpenAI',
    activation: 'enabled',
    package: '@ai-sdk/openai',
    ...overrides,
    variables: {},
  }
  return provider
}

function catalogModel(overrides: Partial<ModelInfo> = {}): ModelInfo {
  return modelInfo({
    id: 'gpt',
    modelID: 'gpt',
    providerID: 'openai',
    name: 'GPT',
    cost: [],
    ...overrides,
  })
}

function tokenInfo(overrides: Partial<TokenUsageInfo> = {}): TokenUsageInfo {
  return {
    input: 0,
    output: 0,
    reasoning: 0,
    cache: { read: 0, write: 0 },
    ...overrides,
  }
}

function usage(overrides: Partial<SessionStatsModelUsage> = {}): SessionStatsModelUsage {
  return {
    model: { id: 'gpt', providerID: 'openai' },
    steps: 1,
    tokens: tokenInfo(),
    cost: 0,
    ...overrides,
  }
}

function usageSource(
  usages: SessionStatsModelUsage[],
  models: ModelInfo[] = [],
  providers: ProviderInfo[] = [],
): UsageSource {
  return { usages, catalog: createUsageCatalog(models, providers) }
}

function requireProvider(providers: UsageProvider[], providerId: string): UsageProvider {
  const provider = providers.find((item) => item.providerId === providerId)
  if (!provider) throw new Error(`Missing provider ${providerId}`)
  return provider
}

function requireModel(provider: UsageProvider, modelId: string) {
  const model = provider.models.find((item) => item.modelId === modelId)
  if (!model) throw new Error(`Missing model ${modelId}`)
  return model
}

describe('summarizeModels', () => {
  it('merges variants and duplicates, sums figures, groups providers and sorts by tokens', () => {
    const source1 = usageSource(
      [
        usage({
          model: { id: 'gpt', providerID: 'openai', variant: 'high' },
          steps: 2,
          cost: 0.5,
          tokens: tokenInfo({ input: 10, output: 5, reasoning: 1, cache: { read: 2, write: 1 } }),
        }),
        usage({
          model: { id: 'gpt', providerID: 'openai', variant: 'low' },
          steps: 1,
          cost: 0.25,
          tokens: tokenInfo({ input: 5 }),
        }),
        usage({
          model: { id: 'mini', providerID: 'openai' },
          steps: 1,
          cost: 0,
          tokens: tokenInfo({ input: 200, output: 50 }),
        }),
      ],
      [
        catalogModel({ id: 'gpt', modelID: 'gpt', providerID: 'openai', name: 'GPT' }),
        catalogModel({ id: 'mini', modelID: 'mini', providerID: 'openai', name: 'Mini' }),
      ],
      [providerFixture({ id: 'openai', name: 'OpenAI' })],
    )
    const source2 = usageSource(
      [
        usage({
          model: { id: 'gpt', providerID: 'openai' },
          steps: 3,
          cost: 1,
          tokens: tokenInfo({ input: 100, output: 20, reasoning: 10, cache: { read: 30, write: 10 } }),
        }),
        usage({
          model: { id: 'claude', providerID: 'anthropic' },
          steps: 1,
          cost: 0,
          tokens: tokenInfo({ input: 100, output: 100 }),
        }),
      ],
      [catalogModel({ id: 'claude', modelID: 'claude', providerID: 'anthropic', name: 'Claude' })],
      [providerFixture({ id: 'anthropic', name: 'Anthropic' })],
    )

    const result = summarizeModels([source1, source2])

    expect(result.providers.map((provider) => provider.providerId)).toEqual(['openai', 'anthropic'])
    const openai = requireProvider(result.providers, 'openai')
    expect(openai.name).toBe('OpenAI')
    expect(openai.models.map((model) => model.modelId)).toEqual(['mini', 'gpt'])
    expect(openai.steps).toBe(7)
    expect(openai.cost).toBe(1.75)
    expect(openai.tokens).toEqual({
      input: 315,
      output: 75,
      reasoning: 11,
      cacheRead: 32,
      cacheWrite: 11,
      total: 444,
    })
    expect(openai.priced).toBe(true)

    const gpt = requireModel(openai, 'gpt')
    expect(gpt.name).toBe('GPT')
    expect(gpt.steps).toBe(6)
    expect(gpt.cost).toBe(1.75)
    expect(gpt.tokens).toEqual({
      input: 115,
      output: 25,
      reasoning: 11,
      cacheRead: 32,
      cacheWrite: 11,
      total: 194,
    })
    expect(gpt.priced).toBe(true)

    const mini = requireModel(openai, 'mini')
    expect(mini.tokens.total).toBe(250)
    expect(mini.priced).toBe(false)

    const anthropic = requireProvider(result.providers, 'anthropic')
    expect(anthropic.name).toBe('Anthropic')
    expect(anthropic.priced).toBe(false)
    expect(requireModel(anthropic, 'claude').tokens).toEqual({
      input: 100,
      output: 100,
      reasoning: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 200,
    })
  })

  it('derives priced from recorded cost or base input/output price and ignores tier-only or zero prices', () => {
    const source = usageSource(
      [
        usage({ model: { id: 'base-input', providerID: 'alpha' } }),
        usage({ model: { id: 'tier-only', providerID: 'alpha' } }),
        usage({ model: { id: 'base-output', providerID: 'beta' } }),
        usage({ model: { id: 'zero-price', providerID: 'delta' } }),
        usage({ model: { id: 'recorded-cost', providerID: 'gamma' }, cost: 0.2 }),
      ],
      [
        catalogModel({
          id: 'base-input',
          modelID: 'base-input',
          providerID: 'alpha',
          cost: [{ input: 2, output: 0, cache: { read: 0, write: 0 } }],
        }),
        catalogModel({
          id: 'tier-only',
          modelID: 'tier-only',
          providerID: 'alpha',
          cost: [{ tier: { type: 'context', size: 200000 }, input: 5, output: 15, cache: { read: 1, write: 2 } }],
        }),
        catalogModel({
          id: 'base-output',
          modelID: 'base-output',
          providerID: 'beta',
          cost: [{ input: 0, output: 3, cache: { read: 0, write: 0 } }],
        }),
        catalogModel({
          id: 'zero-price',
          modelID: 'zero-price',
          providerID: 'delta',
          cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
        }),
      ],
    )

    const result = summarizeModels([source])

    const alpha = requireProvider(result.providers, 'alpha')
    expect(alpha.priced).toBe(true)
    expect(requireModel(alpha, 'base-input').priced).toBe(true)
    expect(requireModel(alpha, 'tier-only').priced).toBe(false)
    expect(requireProvider(result.providers, 'beta').priced).toBe(true)
    expect(requireProvider(result.providers, 'gamma').priced).toBe(true)
    expect(requireProvider(result.providers, 'delta').priced).toBe(false)
    expect(requireModel(requireProvider(result.providers, 'delta'), 'zero-price').priced).toBe(false)
  })

  it('uses names from the first source that knows them and falls back to ids', () => {
    const source1 = usageSource(
      [
        usage({ model: { id: 'gpt', providerID: 'openai' } }),
        usage({ model: { id: 'm2', providerID: 'later' } }),
        usage({ model: { id: 'ghost', providerID: 'mystery' } }),
        usage({ model: { id: 'b1', providerID: 'blank' } }),
        usage({ model: { id: 'em', providerID: 'empty' } }),
      ],
      [
        catalogModel({ id: 'gpt', modelID: 'gpt', providerID: 'openai', name: 'GPT First' }),
        catalogModel({ id: 'b1', modelID: 'b1', providerID: 'blank', name: '' }),
        catalogModel({ id: 'em', modelID: 'em', providerID: 'empty', name: '' }),
      ],
      [
        providerFixture({ id: 'openai', name: 'OpenAI First' }),
        providerFixture({ id: 'blank', name: '' }),
        providerFixture({ id: 'empty', name: '' }),
      ],
    )
    const source2 = usageSource(
      [
        usage({ model: { id: 'gpt', providerID: 'openai' } }),
        usage({ model: { id: 'm2', providerID: 'later' } }),
        usage({ model: { id: 'b1', providerID: 'blank' } }),
      ],
      [
        catalogModel({ id: 'gpt', modelID: 'gpt', providerID: 'openai', name: 'GPT Second' }),
        catalogModel({ id: 'm2', modelID: 'm2', providerID: 'later', name: 'Later Model' }),
        catalogModel({ id: 'b1', modelID: 'b1', providerID: 'blank', name: 'Blank Model' }),
      ],
      [
        providerFixture({ id: 'openai', name: 'OpenAI Second' }),
        providerFixture({ id: 'later', name: 'Later Provider' }),
        providerFixture({ id: 'blank', name: 'Blank Provider' }),
      ],
    )

    const result = summarizeModels([source1, source2])

    const openai = requireProvider(result.providers, 'openai')
    expect(openai.name).toBe('OpenAI First')
    expect(requireModel(openai, 'gpt').name).toBe('GPT First')

    const later = requireProvider(result.providers, 'later')
    expect(later.name).toBe('Later Provider')
    expect(requireModel(later, 'm2').name).toBe('Later Model')

    const mystery = requireProvider(result.providers, 'mystery')
    expect(mystery.name).toBe('mystery')
    expect(requireModel(mystery, 'ghost').name).toBe('ghost')

    const blank = requireProvider(result.providers, 'blank')
    expect(blank.name).toBe('Blank Provider')
    expect(requireModel(blank, 'b1').name).toBe('Blank Model')

    const empty = requireProvider(result.providers, 'empty')
    expect(empty.name).toBe('empty')
    expect(requireModel(empty, 'em').name).toBe('em')
  })

  it('judges unpriced token share per source entry and returns zero without usages', () => {
    const pricedSource = usageSource(
      [usage({ model: { id: 'gpt', providerID: 'openai' }, cost: 0, tokens: tokenInfo({ input: 100 }) })],
      [
        catalogModel({
          id: 'gpt',
          modelID: 'gpt',
          providerID: 'openai',
          cost: [{ input: 10, output: 20, cache: { read: 1, write: 2 } }],
        }),
      ],
      [providerFixture({ id: 'openai' })],
    )
    const unpricedSource = usageSource([
      usage({ model: { id: 'gpt', providerID: 'openai' }, cost: 0, tokens: tokenInfo({ input: 300 }) }),
    ])

    const result = summarizeModels([pricedSource, unpricedSource])

    expect(result.unpricedTokenShare).toBe(0.75)
    expect(requireProvider(result.providers, 'openai').priced).toBe(true)
    expect(requireModel(requireProvider(result.providers, 'openai'), 'gpt').priced).toBe(true)
    expect(summarizeModels([])).toEqual({ providers: [], unpricedTokenShare: 0 })
  })
})

describe('calculateCacheSavings', () => {
  it('calculates savings and multiplier for a priced model', () => {
    const source = usageSource(
      [usage({ tokens: tokenInfo({ cache: { read: 1_000_000, write: 0 } }) })],
      [catalogModel({ cost: [{ input: 10, output: 0, cache: { read: 1, write: 0 } }] })],
    )

    expect(calculateCacheSavings([source])).toEqual({ usd: 9, multiplier: 10, unpricedShare: 0 })
  })

  it('combines partly priced entries with weighted multiplier and per-server pricing', () => {
    const server1 = usageSource(
      [
        usage({
          model: { id: 'shared', providerID: 'acme' },
          tokens: tokenInfo({ cache: { read: 1_000_000, write: 0 } }),
        }),
        usage({
          model: { id: 'missing', providerID: 'acme' },
          tokens: tokenInfo({ cache: { read: 500_000, write: 0 } }),
        }),
      ],
      [
        catalogModel({
          id: 'shared',
          modelID: 'shared',
          providerID: 'acme',
          cost: [{ input: 10, output: 0, cache: { read: 1, write: 0 } }],
        }),
      ],
    )
    const server2 = usageSource(
      [
        usage({
          model: { id: 'shared', providerID: 'acme' },
          tokens: tokenInfo({ cache: { read: 500_000, write: 0 } }),
        }),
      ],
      [
        catalogModel({
          id: 'shared',
          modelID: 'shared',
          providerID: 'acme',
          cost: [{ input: 20, output: 0, cache: { read: 4, write: 0 } }],
        }),
      ],
    )

    const savings = calculateCacheSavings([server1, server2])

    expect(savings.usd).toBeCloseTo(17)
    expect(savings.multiplier).toBeCloseTo(20 / 3)
    expect(savings.unpricedShare).toBeCloseTo(0.25)
  })

  it('treats missing price, zero input price and zero cache read price as unpriced', () => {
    const source = usageSource(
      [
        usage({
          model: { id: 'missing', providerID: 'p1' },
          tokens: tokenInfo({ cache: { read: 100, write: 0 } }),
        }),
        usage({
          model: { id: 'zero-input', providerID: 'p1' },
          tokens: tokenInfo({ cache: { read: 200, write: 0 } }),
        }),
        usage({
          model: { id: 'zero-read', providerID: 'p1' },
          tokens: tokenInfo({ cache: { read: 300, write: 0 } }),
        }),
      ],
      [
        catalogModel({
          id: 'zero-input',
          modelID: 'zero-input',
          providerID: 'p1',
          cost: [{ input: 0, output: 5, cache: { read: 1, write: 0 } }],
        }),
        catalogModel({
          id: 'zero-read',
          modelID: 'zero-read',
          providerID: 'p1',
          cost: [{ input: 10, output: 0, cache: { read: 0, write: 0 } }],
        }),
      ],
    )

    expect(calculateCacheSavings([source])).toEqual({ usd: null, multiplier: null, unpricedShare: 1 })
  })

  it('returns zero savings when there are no cached tokens', () => {
    const source = usageSource(
      [usage({ cost: 0.1, tokens: tokenInfo({ input: 100 }) })],
      [catalogModel({ cost: [{ input: 10, output: 0, cache: { read: 1, write: 0 } }] })],
    )

    expect(calculateCacheSavings([source])).toEqual({ usd: 0, multiplier: null, unpricedShare: 0 })
  })
})

describe('remainderFigures', () => {
  it('subtracts summed usages from totals per field', () => {
    const totals: UsageFigures = {
      steps: 10,
      cost: 5,
      tokens: { input: 100, output: 50, reasoning: 10, cacheRead: 20, cacheWrite: 5, total: 185 },
    }
    const usages = [
      usage({
        steps: 1,
        cost: 0.5,
        tokens: tokenInfo({ input: 40, output: 10, reasoning: 2, cache: { read: 5, write: 1 } }),
      }),
      usage({
        steps: 2,
        cost: 0.75,
        tokens: tokenInfo({ input: 30, output: 20, reasoning: 2, cache: { read: 10, write: 1 } }),
      }),
    ]

    expect(remainderFigures(totals, usages)).toEqual({
      steps: 7,
      cost: 3.75,
      tokens: { input: 30, output: 20, reasoning: 6, cacheRead: 5, cacheWrite: 3, total: 64 },
    })
  })

  it('clamps negative remainders to zero per field and recomputes total', () => {
    const totals: UsageFigures = {
      steps: 2,
      cost: 1,
      tokens: { input: 10, output: 20, reasoning: 5, cacheRead: 0, cacheWrite: 4, total: 39 },
    }
    const usages = [
      usage({
        steps: 2,
        cost: 0.6,
        tokens: tokenInfo({ input: 8, output: 2, reasoning: 8, cache: { read: 0, write: 0 } }),
      }),
      usage({
        steps: 1,
        cost: 0.9,
        tokens: tokenInfo({ input: 7, output: 3, reasoning: 1, cache: { read: 0, write: 1 } }),
      }),
    ]

    expect(remainderFigures(totals, usages)).toEqual({
      steps: 0,
      cost: 0,
      tokens: { input: 0, output: 15, reasoning: 0, cacheRead: 0, cacheWrite: 3, total: 18 },
    })
  })

  it('returns null when there is no remainder or totals are fully covered', () => {
    expect(remainderFigures(emptyUsageFigures(), [])).toBeNull()
    const totals: UsageFigures = {
      steps: 2,
      cost: 1.5,
      tokens: { input: 10, output: 5, reasoning: 1, cacheRead: 2, cacheWrite: 1, total: 19 },
    }
    const covered = [
      usage({
        steps: 2,
        cost: 1.5,
        tokens: tokenInfo({ input: 10, output: 5, reasoning: 1, cache: { read: 2, write: 1 } }),
      }),
    ]
    expect(remainderFigures(totals, covered)).toBeNull()
  })

  it('treats float rounding residue in cost as zero', () => {
    const totals: UsageFigures = {
      steps: 3,
      cost: 0.1 + 0.2,
      tokens: { input: 30, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 30 },
    }
    const usages = [
      usage({
        steps: 3,
        cost: 0.3,
        tokens: tokenInfo({ input: 30 }),
      }),
    ]

    expect(remainderFigures(totals, usages)).toBeNull()
  })

  it('still returns a real cost difference', () => {
    const totals: UsageFigures = {
      steps: 1,
      cost: 0.31,
      tokens: { input: 10, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 10 },
    }
    const usages = [
      usage({
        steps: 1,
        cost: 0.3,
        tokens: tokenInfo({ input: 10 }),
      }),
    ]

    const remainder = remainderFigures(totals, usages)
    if (remainder === null) throw new Error('Expected a cost remainder')
    expect(remainder.steps).toBe(0)
    expect(remainder.cost).toBeCloseTo(0.01)
    expect(remainder.tokens.total).toBe(0)
  })
})

describe('matchesUsageFilter', () => {
  it('matches everything with an empty filter', () => {
    const filter = { providers: [], models: [] }
    expect(matchesUsageFilter({ providerID: 'openai', id: 'gpt' }, filter)).toBe(true)
    expect(matchesUsageFilter({ providerID: 'anthropic', id: 'claude', variant: 'sonnet' }, filter)).toBe(true)
  })

  it('matches all models of a selected provider', () => {
    const filter = { providers: ['openai'], models: [] }
    expect(matchesUsageFilter({ providerID: 'openai', id: 'gpt' }, filter)).toBe(true)
    expect(matchesUsageFilter({ providerID: 'openai', id: 'anything' }, filter)).toBe(true)
    expect(matchesUsageFilter({ providerID: 'anthropic', id: 'gpt' }, filter)).toBe(false)
  })

  it('matches an exact provider and model id while ignoring variant', () => {
    const filter = { providers: [], models: [{ providerID: 'openai', id: 'gpt' }] }
    expect(matchesUsageFilter({ providerID: 'openai', id: 'gpt' }, filter)).toBe(true)
    expect(matchesUsageFilter({ providerID: 'openai', id: 'gpt', variant: 'high' }, filter)).toBe(true)
    expect(matchesUsageFilter({ providerID: 'anthropic', id: 'gpt' }, filter)).toBe(false)
    expect(matchesUsageFilter({ providerID: 'openai', id: 'mini' }, filter)).toBe(false)
  })

  it('unions provider and model filters', () => {
    const filter = { providers: ['openai'], models: [{ providerID: 'anthropic', id: 'claude' }] }
    expect(matchesUsageFilter({ providerID: 'openai', id: 'gpt' }, filter)).toBe(true)
    expect(matchesUsageFilter({ providerID: 'openai', id: 'claude' }, filter)).toBe(true)
    expect(matchesUsageFilter({ providerID: 'anthropic', id: 'claude' }, filter)).toBe(true)
    expect(matchesUsageFilter({ providerID: 'anthropic', id: 'gpt' }, filter)).toBe(false)
  })
})
