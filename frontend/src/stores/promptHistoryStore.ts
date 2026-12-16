import { create } from 'zustand'
import { z } from 'zod'
import { readStoredValue, writeStoredValue } from '@/lib/persistentStorage'

export const PROMPT_HISTORY_STORAGE_KEY = 'oc:prompt-history:v2'
const MAX_HISTORY_PER_SESSION = 50
const MAX_SESSIONS = 100

const historySchema = z.record(z.string(), z.array(z.string()))

interface PromptHistoryStore {
  histories: Record<string, string[]>
  addPrompt: (sessionID: string, prompt: string) => void
  getPrompt: (sessionID: string, index: number) => string | undefined
  length: (sessionID: string) => number
}

function loadHistories(): Record<string, string[]> {
  const stored = readStoredValue(PROMPT_HISTORY_STORAGE_KEY)
  if (!stored) return {}
  try {
    const parsed = historySchema.safeParse(JSON.parse(stored))
    if (parsed.success) return parsed.data
  } catch {
    return {}
  }
  return {}
}

function saveHistories(histories: Record<string, string[]>): void {
  const entries = Object.entries(histories).slice(-MAX_SESSIONS)
  writeStoredValue(PROMPT_HISTORY_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)))
}

export const usePromptHistoryStore = create<PromptHistoryStore>((set, get) => ({
  histories: loadHistories(),
  addPrompt: (sessionID, prompt) => {
    const trimmed = prompt.trim()
    if (!trimmed || !sessionID) return
    set((state) => {
      const existing = state.histories[sessionID] ?? []
      const filtered = existing.filter((item) => item !== trimmed)
      const next = [...filtered, trimmed].slice(-MAX_HISTORY_PER_SESSION)
      const histories = { ...state.histories, [sessionID]: next }
      saveHistories(histories)
      return { histories }
    })
  },
  getPrompt: (sessionID, index) => {
    const history = get().histories[sessionID]
    if (!history || index < 0 || index >= history.length) return undefined
    return history[index]
  },
  length: (sessionID) => get().histories[sessionID]?.length ?? 0,
}))