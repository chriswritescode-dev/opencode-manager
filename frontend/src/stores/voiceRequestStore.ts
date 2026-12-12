import { create } from 'zustand'

interface VoiceRequestStore {
  requested: boolean
  request: () => void
  consume: () => boolean
}

export const useVoiceRequestStore = create<VoiceRequestStore>()((set, get) => ({
  requested: false,
  request: () => set({ requested: true }),
  consume: () => {
    if (!get().requested) return false
    set({ requested: false })
    return true
  },
}))
