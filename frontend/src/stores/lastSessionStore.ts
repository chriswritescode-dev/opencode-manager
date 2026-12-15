import { create } from 'zustand'
import { readStoredValue, writeStoredValue } from '@/lib/persistentStorage'

const LAST_SESSION_STORAGE_KEY = 'oc:last-session-per-server'

interface LastSessionEntry {
  sessionId: string
  directory?: string
}

type LastSessionMap = Record<string, LastSessionEntry>

function readStoredMap(): LastSessionMap {
  const stored = readStoredValue(LAST_SESSION_STORAGE_KEY)
  if (stored === null) return {}
  try {
    const parsed = JSON.parse(stored)
    return typeof parsed === 'object' && parsed !== null ? parsed as LastSessionMap : {}
  } catch {
    return {}
  }
}

interface LastSessionStore {
  lastSessionByServer: LastSessionMap
  rememberSession: (serverId: string, sessionId: string, directory?: string) => void
  getLastSession: (serverId: string) => LastSessionEntry | undefined
}

export const useLastSessionStore = create<LastSessionStore>((set, get) => ({
  lastSessionByServer: readStoredMap(),
  rememberSession: (serverId, sessionId, directory) => {
    const next = { ...get().lastSessionByServer, [serverId]: { sessionId, ...(directory ? { directory } : {}) } }
    writeStoredValue(LAST_SESSION_STORAGE_KEY, next)
    set({ lastSessionByServer: next })
  },
  getLastSession: (serverId) => get().lastSessionByServer[serverId],
}))
