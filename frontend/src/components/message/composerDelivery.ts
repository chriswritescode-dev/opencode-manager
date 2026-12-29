export type ComposerDelivery = 'steer' | 'queue'

export interface ResolveDeliveryInput {
  isBusy: boolean
  choice?: ComposerDelivery
}

export function resolveDelivery({ isBusy, choice }: ResolveDeliveryInput): ComposerDelivery | undefined {
  if (!isBusy) return undefined
  return choice ?? 'steer'
}
