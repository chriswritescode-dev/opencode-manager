import type { Session } from '@/api/types'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'

export function buildSessionKey(directory: string | undefined, id: string): string {
  return `${directory ?? ''}:${id}`
}

export function buildScopedSessionKey(
  serverId: string,
  directory: string | undefined,
  id: string,
): string {
  return `${serverId}:${buildSessionKey(directory, id)}`
}

export function getSessionKey(session: Pick<Session, 'id' | 'location'>): string {
  return buildSessionKey(session.location.directory, session.id)
}

export function buildPinnedSessionKeys(
  pins: ReadonlyArray<{ directory: string; sessionId: string; serverId?: string }>,
  serverId: string = LOCAL_OPENCODE_SERVER_ID,
): Set<string> {
  const keys = new Set<string>()
  for (const pin of pins) {
    if ((pin.serverId ?? LOCAL_OPENCODE_SERVER_ID) === serverId) {
      keys.add(buildSessionKey(pin.directory, pin.sessionId))
    }
  }
  return keys
}

export function buildAllPinnedSessionKeys(
  pins: ReadonlyArray<{ directory: string; sessionId: string; serverId?: string }>,
): Set<string> {
  return new Set(
    pins.map((pin) =>
      buildScopedSessionKey(
        pin.serverId ?? LOCAL_OPENCODE_SERVER_ID,
        pin.directory,
        pin.sessionId,
      ),
    ),
  )
}
