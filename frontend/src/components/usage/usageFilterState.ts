import type { ModelRef } from '@opencode-manager/shared/opencode'
import type { UsageFilterOption } from '@opencode-manager/shared/schemas'

export interface UsageFilterSelection {
  providers: string[]
  models: ModelRef[]
}

export const EMPTY_USAGE_FILTER: UsageFilterSelection = { providers: [], models: [] }

function hasProvider(selection: UsageFilterSelection, providerId: string): boolean {
  return selection.providers.includes(providerId)
}

function hasModel(selection: UsageFilterSelection, providerId: string, modelId: string): boolean {
  return selection.models.some((model) => model.providerID === providerId && model.id === modelId)
}

function normalizeProviders(providers: readonly string[]): string[] {
  return [...new Set(providers)].sort()
}

function normalizeModels(models: readonly ModelRef[]): ModelRef[] {
  const seen = new Set<string>()
  const unique: ModelRef[] = []
  for (const model of models) {
    const key = `${model.providerID}\u0000${model.id}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push({ providerID: model.providerID, id: model.id })
  }
  return unique.sort((a, b) => a.providerID.localeCompare(b.providerID) || a.id.localeCompare(b.id))
}

function makeSelection(providers: readonly string[], models: readonly ModelRef[]): UsageFilterSelection {
  return {
    providers: normalizeProviders(providers),
    models: normalizeModels(models),
  }
}

function optionModelIds(option: UsageFilterOption): Set<string> {
  return new Set(option.models.map((model) => model.modelId))
}

function removeOptionModels(models: readonly ModelRef[], option: UsageFilterOption): ModelRef[] {
  const modelIds = optionModelIds(option)
  return models.filter((model) => model.providerID !== option.providerId || !modelIds.has(model.id))
}

export function hasActiveUsageFilter(selection: UsageFilterSelection): boolean {
  return selection.providers.length > 0 || selection.models.length > 0
}

export function isProviderChecked(selection: UsageFilterSelection, option: UsageFilterOption): boolean {
  if (hasProvider(selection, option.providerId)) return true
  return option.models.length > 0
    && option.models.every((model) => hasModel(selection, option.providerId, model.modelId))
}

export function isModelChecked(selection: UsageFilterSelection, providerId: string, modelId: string): boolean {
  return hasProvider(selection, providerId) || hasModel(selection, providerId, modelId)
}

export function providerCheckState(selection: UsageFilterSelection, option: UsageFilterOption): boolean | 'indeterminate' {
  if (hasProvider(selection, option.providerId)) return true
  if (option.models.length === 0) return false
  const selectedCount = option.models.filter((model) => hasModel(selection, option.providerId, model.modelId)).length
  if (selectedCount === 0) return false
  if (selectedCount === option.models.length) return true
  return 'indeterminate'
}

export function toggleProviderSelection(selection: UsageFilterSelection, option: UsageFilterOption): UsageFilterSelection {
  const nextProviders = selection.providers.filter((providerId) => providerId !== option.providerId)
  const nextModels = removeOptionModels(selection.models, option)
  if (isProviderChecked(selection, option)) {
    return makeSelection(nextProviders, nextModels)
  }
  return makeSelection([...nextProviders, option.providerId], nextModels)
}

export function toggleModelSelection(selection: UsageFilterSelection, option: UsageFilterOption, modelId: string): UsageFilterSelection {
  const providerSelected = hasProvider(selection, option.providerId)
  const modelSelected = isModelChecked(selection, option.providerId, modelId)
  if (modelSelected) {
    if (providerSelected) {
      const nextProviders = selection.providers.filter((providerId) => providerId !== option.providerId)
      const remainingModels = option.models
        .filter((model) => model.modelId !== modelId)
        .map((model) => ({ providerID: option.providerId, id: model.modelId }))
      return makeSelection(nextProviders, [...selection.models, ...remainingModels])
    }
    return makeSelection(
      selection.providers,
      selection.models.filter((model) => model.providerID !== option.providerId || model.id !== modelId),
    )
  }

  const nextModels = [
    ...selection.models,
    { providerID: option.providerId, id: modelId },
  ]
  const allSelected = option.models.length > 0
    && option.models.every((model) => nextModels.some((entry) => entry.providerID === option.providerId && entry.id === model.modelId))
  if (allSelected) {
    return makeSelection([...selection.providers, option.providerId], removeOptionModels(nextModels, option))
  }
  return makeSelection(selection.providers, nextModels)
}
