import { create } from 'zustand'
import { z } from 'zod'
import { readStoredValue, writeStoredValue } from '@/lib/persistentStorage'

const LAST_SESSION_STORAGE_KEY = 'oc:last-session-per-server'

const LastSessionEntrySchema = z.object({
  sessionId: z.string(),
  directory: z.string().optional(),
})

const LastSessionMapSchema = z.record(z.string(), LastSessionEntrySchema)

type LastSessionEntry = z.infer<typeof LastSessionEntrySchema>

type LastSessionMap = z.infer<typeof LastSessionMapSchema>

function readStoredMap(): LastSessionMap {
  const stored = readStoredValue(LAST_SESSION_STORAGE_KEY)
  if (stored === null) return {}
  const parsed = LastSessionMapSchema.safeParse(JSON.parse(stored))
  return parsed.success ? parsed.data : {}
}

function toStoredValue(map: LastSessionMap): z.infer<typeof LastSessionMapSchema> {
  return map
}

interface LastSessionStore {
  lastSessionByServer: LastSessionMap
  rememberSession: (serverId: string, sessionId: string, directory?: string) => void
  getLastSession: (serverId: string) => LastSessionEntry | undefined
}

export const useLastSessionStore = create<LastSessionStore>((set, get) => ({
  lastSessionByServer: readStoredMap(),
  rememberSession: (serverId, sessionId, directory) => {
    const entry = directory !== undefined
      ? { sessionId, directory }
      : { sessionId }
    const next = { ...get().lastSessionByServer, [serverId]: entry }
    writeStoredValue(LAST_SESSION_STORAGE_KEY, toStoredValue(next))
    set({ lastSessionByServer: next })
  },
  getLastSession: (serverId) => get().lastSessionByServer[serverId],
}))