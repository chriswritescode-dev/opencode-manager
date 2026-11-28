import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface VoiceConversationStore {
  readRepliesAloud: boolean
  setReadRepliesAloud: (readRepliesAloud: boolean) => void
}

export const useVoiceConversationStore = create<VoiceConversationStore>()(
  persist(
    (set) => ({
      readRepliesAloud: true,
      setReadRepliesAloud: (readRepliesAloud: boolean) => set({ readRepliesAloud }),
    }),
    {
      name: 'opencode-voice-conversation',
      partialize: (state) => ({ readRepliesAloud: state.readRepliesAloud }),
    },
  ),
)
