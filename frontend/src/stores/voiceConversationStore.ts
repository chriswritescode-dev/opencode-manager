import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface VoiceConversationStore {
  readRepliesAloud: boolean
  setReadRepliesAloud: (readRepliesAloud: boolean) => void
  activeVoiceCount: number
  incrementActiveVoice: () => void
  decrementActiveVoice: () => void
}

export const useVoiceConversationStore = create<VoiceConversationStore>()(
  persist(
    (set) => ({
      readRepliesAloud: true,
      setReadRepliesAloud: (readRepliesAloud: boolean) => set({ readRepliesAloud }),
      activeVoiceCount: 0,
      incrementActiveVoice: () =>
        set((state) => ({ activeVoiceCount: state.activeVoiceCount + 1 })),
      decrementActiveVoice: () =>
        set((state) => ({ activeVoiceCount: Math.max(0, state.activeVoiceCount - 1) })),
    }),
    {
      name: 'opencode-voice-conversation',
      partialize: (state) => ({ readRepliesAloud: state.readRepliesAloud }),
    },
  ),
)
