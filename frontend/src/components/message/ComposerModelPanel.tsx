import { memo } from 'react'
import type { ModelSelectionSession } from '@/hooks/useModelSelection'
import { ModelPicker } from '@/components/model/ModelPicker'
import { VariantChips } from './VariantChips'

interface ComposerModelPanelProps {
  directory?: string
  session?: ModelSelectionSession
  active: boolean
  onSelect: () => void
  onBack: () => void
  availableVariants: string[]
  currentVariant: string | undefined
  onSelectVariant: (variant: string | undefined) => void
}

export const ComposerModelPanel = memo(function ComposerModelPanel({
  directory,
  session,
  active,
  onSelect,
  onBack,
  availableVariants,
  currentVariant,
  onSelectVariant,
}: ComposerModelPanelProps) {
  return (
    <div
      data-testid="composer-model-panel"
      className="flex h-[min(60dvh,26rem)] flex-col overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="min-h-0 flex-1 overflow-hidden">
        <ModelPicker
          directory={directory}
          session={session}
          active={active}
          onSelect={onSelect}
          onBack={onBack}
        />
      </div>
      {availableVariants.length > 0 ? (
        <div className="shrink-0 border-t border-border py-1.5">
          <VariantChips
            availableVariants={availableVariants}
            currentVariant={currentVariant}
            onSelect={onSelectVariant}
            mobile
          />
        </div>
      ) : null}
    </div>
  )
})
