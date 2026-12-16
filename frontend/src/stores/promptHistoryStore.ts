import { create } from 'zustand'
import { z } from 'zod'
import { readStoredValue, writeStoredValue } from '@/lib/persistentStorage'

export const PROMPT_HISTORY_STORAGE_KEY = 'oc:prompt-history:v1'
const MAX_HISTORY = 50

const historySchema = z.array(z.string())

interface PromptHistoryStore {
  history: string[]
  addPrompt: (prompt: string) => void
  getPrompt: (index: number) => string | undefined
  length: () => number
}

function loadHistory(): string[] {
  const stored = readStoredValue(PROMPT_HISTORY_STORAGE_KEY)
  if (!stored) return []
  try {
    const parsed = historySchema.safeParse(JSON.parse(stored))
    if (parsed.success) return parsed.data
  } catch {
    return []
  }
  return []
}

function saveHistory(history: string[]): void {
  writeStoredValue(PROMPT_HISTORY_STORAGE_KEY, JSON.stringify(history))
}

export const usePromptHistoryStore = create<PromptHistoryStore>((set, get) => ({
  history: loadHistory(),
  addPrompt: (prompt) => {
    const trimmed = prompt.trim()
    if (!trimmed) return
    set((state) => {
      const filtered = state.history.filter((item) => item !== trimmed)
      const next = [...filtered, trimmed].slice(-MAX_HISTORY)
      saveHistory(next)
      return { history: next }
    })
  },
  getPrompt: (index) => {
    const { history } = get()
    if (index < 0 || index >= history.length) return undefined
    return history[index]
  },
  length: () => get().history.length,
}))