import { LoaderCircle } from 'lucide-react'
import type { VoicePhase } from '@opencode-manager/shared/opencode'
import { cn } from '@/lib/utils'
import { PHASE_ICONS, PHASE_PRESENTATION } from './voicePhasePresentation'

const GLYPH_CLASS = 'size-[26px]'

export interface VoiceConversationOrbProps {
  phase: VoicePhase
  label: string
  onPress: () => void
  disabled?: boolean
}

export function VoiceConversationOrb({
  phase,
  label,
  onPress,
  disabled = false,
}: VoiceConversationOrbProps) {
  const presentation = PHASE_PRESENTATION[phase]
  const Glyph = PHASE_ICONS[phase]
  const motion = cn(presentation.animation, 'motion-reduce:animate-none')

  return (
    <button
      type="button"
      aria-label={label}
      aria-busy={phase === 'sending'}
      disabled={disabled}
      onClick={onPress}
      className={cn(
        'relative flex size-[72px] shrink-0 items-center justify-center rounded-full transition-opacity disabled:cursor-not-allowed disabled:opacity-50',
        phase === 'paused' && 'opacity-50',
      )}
    >
      <span aria-hidden="true" className={cn('absolute inset-0 rounded-full', presentation.halo, motion)} />
      <span
        aria-hidden="true"
        className={cn(
          'relative flex size-16 items-center justify-center rounded-full shadow-md',
          presentation.core,
          motion,
        )}
      >
        {phase === 'sending' ? (
          <LoaderCircle className={cn(GLYPH_CLASS, 'animate-spin motion-reduce:animate-none')} />
        ) : (
          <Glyph className={GLYPH_CLASS} />
        )}
      </span>
    </button>
  )
}
