import { Hourglass, LoaderCircle, MessageSquarePlus, Mic, MicOff, Volume2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { VoicePhase } from '@opencode-manager/shared/opencode'

export interface PhasePresentation {
  core: string
  halo: string
  animation: string
}

export const PHASE_PRESENTATION = {
  off: {
    core: 'bg-muted-foreground text-background',
    halo: 'bg-muted-foreground/15',
    animation: '',
  },
  listening: {
    core: 'bg-primary text-primary-foreground',
    halo: 'bg-primary/15',
    animation: 'animate-voice-orb-breathe',
  },
  sending: {
    core: 'bg-primary text-primary-foreground',
    halo: 'bg-primary/15',
    animation: '',
  },
  working: {
    core: 'bg-highlight text-highlight-foreground',
    halo: 'bg-highlight/15',
    animation: 'animate-voice-orb-work',
  },
  speaking: {
    core: 'bg-success text-success-foreground',
    halo: 'bg-success/15',
    animation: 'animate-voice-orb-speak',
  },
  recording: {
    core: 'bg-warning text-warning-foreground',
    halo: 'bg-warning/15',
    animation: 'animate-voice-orb-breathe',
  },
  paused: {
    core: 'bg-muted-foreground text-background',
    halo: 'bg-muted-foreground/5',
    animation: '',
  },
} satisfies Record<VoicePhase, PhasePresentation>

export const PHASE_ICONS = {
  off: MicOff,
  listening: Mic,
  sending: LoaderCircle,
  working: Hourglass,
  speaking: Volume2,
  recording: MessageSquarePlus,
  paused: MicOff,
} satisfies Record<VoicePhase, LucideIcon>
