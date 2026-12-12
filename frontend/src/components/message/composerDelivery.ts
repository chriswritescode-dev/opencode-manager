export type ComposerDelivery = 'steer' | 'queue'

export interface ResolveDeliveryInput {
  isMobile: boolean
  isStreaming: boolean
  choice?: ComposerDelivery
}

export function resolveDelivery({ isMobile, isStreaming, choice }: ResolveDeliveryInput): ComposerDelivery | undefined {
  if (!isStreaming) return undefined
  if (!isMobile) return 'queue'
  return choice ?? 'steer'
}
