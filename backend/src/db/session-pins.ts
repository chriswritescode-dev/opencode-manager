import { Database } from 'bun:sqlite'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { z } from 'zod'
import { selectRows } from './rows'

const SessionPinRowSchema = z.object({
  session_id: z.string(),
  directory: z.string(),
  server_id: z.string(),
  pinned_at: z.number(),
})

export interface SessionPinRecord {
  sessionId: string
  directory: string
  serverId: string
  pinnedAt: number
}

export function ensureSessionPinsTable(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS session_pins (
      session_id TEXT NOT NULL,
      directory TEXT NOT NULL,
      server_id TEXT NOT NULL DEFAULT '${LOCAL_OPENCODE_SERVER_ID}',
      pinned_at INTEGER NOT NULL,
      PRIMARY KEY (server_id, session_id, directory)
    )
  `)
}

export function listSessionPins(db: Database): SessionPinRecord[] {
  const rows = selectRows(
    db,
    SessionPinRowSchema,
    'SELECT session_id, directory, server_id, pinned_at FROM session_pins ORDER BY pinned_at DESC',
  )
  return rows.map(r => ({
    sessionId: r.session_id,
    directory: r.directory,
    serverId: r.server_id,
    pinnedAt: r.pinned_at,
  }))
}

export function setSessionPin(
  db: Database,
  sessionId: string,
  directory: string,
  pinned: boolean,
  serverId: string = LOCAL_OPENCODE_SERVER_ID,
): SessionPinRecord[] {
  const run = db.transaction(() => {
    if (pinned) {
      db.prepare(`
        INSERT INTO session_pins(session_id, directory, server_id, pinned_at)
        VALUES(?,?,?,?)
        ON CONFLICT(server_id, session_id, directory) DO UPDATE SET pinned_at=excluded.pinned_at
      `).run(sessionId, directory, serverId, Date.now())
    } else {
      db.prepare('DELETE FROM session_pins WHERE server_id = ? AND session_id = ? AND directory = ?').run(serverId, sessionId, directory)
    }
    return listSessionPins(db)
  })
  return run()
}

export function deleteSessionPinsForServer(db: Database, serverId: string): void {
  const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'session_pins'").get()
  if (!table) {
    return
  }
  db.prepare('DELETE FROM session_pins WHERE server_id = ?').run(serverId)
}
