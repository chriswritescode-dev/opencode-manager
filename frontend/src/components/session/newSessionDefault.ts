import { z } from 'zod'
import { parseJsonText } from '@opencode-manager/shared/utils'
import { readStoredValue, writeStoredValue } from '@/lib/persistentStorage'

export const NEW_SESSION_DEFAULT_MODE_KEY = 'oc:new-session-default'
export const NEW_SESSION_DEFAULT_PROJECT_KEY = 'oc:new-session-default-project'

export const newSessionDefaultModeSchema = z.enum(['recent-project', 'default-directory'])

export type NewSessionDefaultMode = z.infer<typeof newSessionDefaultModeSchema>

export const DEFAULT_NEW_SESSION_MODE: NewSessionDefaultMode = 'recent-project'

const defaultProjectMapSchema = z.record(z.string(), z.string())

export function readNewSessionDefault(): NewSessionDefaultMode {
  const stored = readStoredValue(NEW_SESSION_DEFAULT_MODE_KEY)
  if (stored === null) return DEFAULT_NEW_SESSION_MODE
  const parsed = newSessionDefaultModeSchema.safeParse(parseJsonText(stored))
  return parsed.success ? parsed.data : DEFAULT_NEW_SESSION_MODE
}

export function writeNewSessionDefault(mode: NewSessionDefaultMode): void {
  writeStoredValue(NEW_SESSION_DEFAULT_MODE_KEY, mode)
}

export function readDefaultProject(serverId: string): string | null {
  const stored = readStoredValue(NEW_SESSION_DEFAULT_PROJECT_KEY)
  if (stored === null) return null
  const parsed = defaultProjectMapSchema.safeParse(parseJsonText(stored))
  return parsed.success ? parsed.data[serverId] ?? null : null
}

export function readPreferredDirectory(serverId: string): string | null {
  if (readNewSessionDefault() !== 'default-directory') return null
  return readDefaultProject(serverId)
}

export function writeDefaultProject(serverId: string, directory: string): void {
  const stored = readStoredValue(NEW_SESSION_DEFAULT_PROJECT_KEY)
  const parsed = stored === null ? null : defaultProjectMapSchema.safeParse(parseJsonText(stored))
  const current = parsed?.success ? parsed.data : {}
  writeStoredValue(NEW_SESSION_DEFAULT_PROJECT_KEY, { ...current, [serverId]: directory })
}
