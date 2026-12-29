import {
  findModelInfo,
  type ModelCost,
  type ModelInfo,
  type ModelRef,
  type ProviderInfo,
  type SessionStatsModelUsage,
  type TokenUsageInfo,
} from '@opencode-manager/shared/opencode'
import type {
  UsageCacheSavings,
  UsageFigures,
  UsageModel,
  UsageProvider,
  UsageTokens,
} from '@opencode-manager/shared/schemas'

export interface UsageCatalog {
  models: ModelInfo[]
  providers: ProviderInfo[]
}

export interface UsageSource {
  usages: SessionStatsModelUsage[]
  catalog: UsageCatalog
}

export interface UsageModelSummary {
  providers: UsageProvider[]
  unpricedTokenShare: number
}

export interface UsageFilter {
  providers: string[]
  models: ModelRef[]
}

interface ModelAccumulator {
  providerId: string
  modelId: string
  name: string | undefined
  steps: number
  cost: number
  tokens: UsageTokens
  priced: boolean
}

interface ProviderAccumulator {
  providerId: string
  name: string | undefined
  models: Map<string, ModelAccumulator>
}

export function createUsageCatalog(models: ModelInfo[], providers: ProviderInfo[]): UsageCatalog {
  return { models, providers }
}

export function emptyUsageTokens(): UsageTokens {
  return { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
}

export function emptyUsageFigures(): UsageFigures {
  return { steps: 0, cost: 0, tokens: emptyUsageTokens() }
}

export function usageTokensFromInfo(tokens: TokenUsageInfo): UsageTokens {
  const input = tokens.input
  const output = tokens.output
  const reasoning = tokens.reasoning
  const cacheRead = tokens.cache.read
  const cacheWrite = tokens.cache.write
  return {
    input,
    output,
    reasoning,
    cacheRead,
    cacheWrite,
    total: input + output + reasoning + cacheRead + cacheWrite,
  }
}

export function addUsageTokens(left: UsageTokens, right: UsageTokens): UsageTokens {
  const input = left.input + right.input
  const output = left.output + right.output
  const reasoning = left.reasoning + right.reasoning
  const cacheRead = left.cacheRead + right.cacheRead
  const cacheWrite = left.cacheWrite + right.cacheWrite
  return {
    input,
    output,
    reasoning,
    cacheRead,
    cacheWrite,
    total: input + output + reasoning + cacheRead + cacheWrite,
  }
}

export function addUsageFigures(left: UsageFigures, right: UsageFigures): UsageFigures {
  return {
    steps: left.steps + right.steps,
    cost: left.cost + right.cost,
    tokens: addUsageTokens(left.tokens, right.tokens),
  }
}

export function sumUsageFigures(usages: SessionStatsModelUsage[]): UsageFigures {
  let steps = 0
  let cost = 0
  let tokens = emptyUsageTokens()
  for (const usage of usages) {
    steps += usage.steps
    cost += usage.cost
    tokens = addUsageTokens(tokens, usageTokensFromInfo(usage.tokens))
  }
  return { steps, cost, tokens }
}

function baseModelPrice(model: ModelInfo | undefined): ModelCost | null {
  if (!model) return null
  for (const cost of model.cost) {
    if (cost.tier === undefined) return cost
  }
  return null
}

function isPricedEntry(cost: number, price: ModelCost | null): boolean {
  if (cost > 0) return true
  return price !== null && (price.input > 0 || price.output > 0)
}

function findProviderName(providers: ProviderInfo[], providerId: string): string | undefined {
  for (const provider of providers) {
    if (provider.id === providerId && provider.name.length > 0) return provider.name
  }
  return undefined
}

function compareIds(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

export function summarizeModels(sources: UsageSource[]): UsageModelSummary {
  const providerMap = new Map<string, ProviderAccumulator>()
  let totalTokens = 0
  let unpricedTokens = 0

  for (const source of sources) {
    for (const usage of source.usages) {
      const providerId = usage.model.providerID
      const modelId = usage.model.id
      const info = findModelInfo(source.catalog.models, { providerID: providerId, modelID: modelId })
      const price = baseModelPrice(info)
      const entryTokens = usageTokensFromInfo(usage.tokens)
      const entryPriced = isPricedEntry(usage.cost, price)
      totalTokens += entryTokens.total
      if (!entryPriced) unpricedTokens += entryTokens.total

      let provider = providerMap.get(providerId)
      if (!provider) {
        provider = { providerId, name: undefined, models: new Map() }
        providerMap.set(providerId, provider)
      }
      if (provider.name === undefined) {
        const providerName = findProviderName(source.catalog.providers, providerId)
        if (providerName !== undefined) provider.name = providerName
      }

      let model = provider.models.get(modelId)
      if (!model) {
        model = {
          providerId,
          modelId,
          name: undefined,
          steps: 0,
          cost: 0,
          tokens: emptyUsageTokens(),
          priced: false,
        }
        provider.models.set(modelId, model)
      }
      if (model.name === undefined && info !== undefined && info.name.length > 0) {
        model.name = info.name
      }
      model.steps += usage.steps
      model.cost += usage.cost
      model.tokens = addUsageTokens(model.tokens, entryTokens)
      model.priced = model.priced || entryPriced
    }
  }

  const providers: UsageProvider[] = []
  for (const accumulator of providerMap.values()) {
    const models: UsageModel[] = []
    let steps = 0
    let cost = 0
    let tokens = emptyUsageTokens()
    let priced = false
    for (const modelAccumulator of accumulator.models.values()) {
      const model: UsageModel = {
        providerId: modelAccumulator.providerId,
        modelId: modelAccumulator.modelId,
        name: modelAccumulator.name ?? modelAccumulator.modelId,
        steps: modelAccumulator.steps,
        cost: modelAccumulator.cost,
        tokens: modelAccumulator.tokens,
        priced: modelAccumulator.priced,
      }
      models.push(model)
      steps += model.steps
      cost += model.cost
      tokens = addUsageTokens(tokens, model.tokens)
      priced = priced || model.priced
    }
    models.sort((left, right) => {
      if (right.tokens.total !== left.tokens.total) return right.tokens.total - left.tokens.total
      return compareIds(left.modelId, right.modelId)
    })
    providers.push({
      providerId: accumulator.providerId,
      name: accumulator.name ?? accumulator.providerId,
      steps,
      cost,
      tokens,
      priced,
      models,
    })
  }

  providers.sort((left, right) => {
    if (right.tokens.total !== left.tokens.total) return right.tokens.total - left.tokens.total
    return compareIds(left.providerId, right.providerId)
  })

  return {
    providers,
    unpricedTokenShare: totalTokens === 0 ? 0 : unpricedTokens / totalTokens,
  }
}

export function calculateCacheSavings(sources: UsageSource[]): UsageCacheSavings {
  let allCached = 0
  let unpricedCached = 0
  let pricedCached = 0
  let pricedUsd = 0
  let weightedInput = 0
  let weightedCacheRead = 0

  for (const source of sources) {
    for (const usage of source.usages) {
      const cacheRead = usage.tokens.cache.read
      allCached += cacheRead
      const info = findModelInfo(source.catalog.models, {
        providerID: usage.model.providerID,
        modelID: usage.model.id,
      })
      const price = baseModelPrice(info)
      if (price !== null && price.input > 0 && price.cache.read > 0) {
        pricedUsd += (cacheRead * Math.max(0, price.input - price.cache.read)) / 1_000_000
        if (cacheRead > 0) {
          pricedCached += cacheRead
          weightedInput += cacheRead * price.input
          weightedCacheRead += cacheRead * price.cache.read
        }
      } else {
        unpricedCached += cacheRead
      }
    }
  }

  if (allCached === 0) return { usd: 0, multiplier: null, unpricedShare: 0 }
  const unpricedShare = unpricedCached / allCached
  if (pricedCached === 0) return { usd: null, multiplier: null, unpricedShare }
  return {
    usd: pricedUsd,
    multiplier: weightedInput / weightedCacheRead,
    unpricedShare,
  }
}

export function remainderFigures(totals: UsageFigures, usages: SessionStatsModelUsage[]): UsageFigures | null {
  const sum = sumUsageFigures(usages)
  const steps = Math.max(0, totals.steps - sum.steps)
  const rawCost = totals.cost - sum.cost
  const cost = rawCost > 1e-9 ? rawCost : 0
  const input = Math.max(0, totals.tokens.input - sum.tokens.input)
  const output = Math.max(0, totals.tokens.output - sum.tokens.output)
  const reasoning = Math.max(0, totals.tokens.reasoning - sum.tokens.reasoning)
  const cacheRead = Math.max(0, totals.tokens.cacheRead - sum.tokens.cacheRead)
  const cacheWrite = Math.max(0, totals.tokens.cacheWrite - sum.tokens.cacheWrite)
  const total = input + output + reasoning + cacheRead + cacheWrite
  if (steps === 0 && cost === 0 && total === 0) return null
  return {
    steps,
    cost,
    tokens: { input, output, reasoning, cacheRead, cacheWrite, total },
  }
}

export function matchesUsageFilter(ref: ModelRef, filter: UsageFilter): boolean {
  if (filter.providers.length === 0 && filter.models.length === 0) return true
  if (filter.providers.includes(ref.providerID)) return true
  for (const model of filter.models) {
    if (model.providerID === ref.providerID && model.id === ref.id) return true
  }
  return false
}
