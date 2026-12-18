import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { Database } from 'bun:sqlite'
import { z } from 'zod'
import { migrate } from '../../src/db/migration-runner'
import { allMigrations } from '../../src/db/migrations'
import migration from '../../src/db/migrations/202612182040-session-pins-server-scope'
import { listSessionPins, setSessionPin } from '../../src/db/session-pins'
import { selectRow, selectTableColumns } from '../../src/db/rows'

const CountRowSchema = z.object({ count: z.number() })

function createTestDb(): Database {
  const db = new Database(':memory:')
  migrate(db, allMigrations)
  return db
}

function createLegacyTable(db: Database): void {
  db.run(`
    CREATE TABLE session_pins (
      session_id TEXT NOT NULL,
      directory TEXT NOT NULL,
      pinned_at INTEGER NOT NULL,
      PRIMARY KEY (session_id, directory)
    )
  `)
}

function tableColumns(db: Database, table: string): string[] {
  return selectTableColumns(db, table).map((column) => column.name)
}

function primaryKeyColumns(db: Database, table: string): string[] {
  return selectTableColumns(db, table)
    .filter((column) => column.pk > 0)
    .sort((left, right) => left.pk - right.pk)
    .map((column) => column.name)
}

function countRows(db: Database, table: string): number {
  return selectRow(db, CountRowSchema, `SELECT COUNT(*) AS count FROM ${table}`)?.count ?? 0
}

describe('202612182040 session pins server scope migration', () => {
  let db: Database

  beforeEach(() => {
    db = createTestDb()
  })

  afterEach(() => {
    db.close()
  })

  it('scopes session_pins by server on a fresh database', () => {
    expect(tableColumns(db, 'session_pins')).toContain('server_id')
    expect(primaryKeyColumns(db, 'session_pins')).toEqual(['server_id', 'session_id', 'directory'])
  })

  it('stores distinct pins for the same session and directory on different servers', () => {
    setSessionPin(db, 'ses_shared', '/repo', true)
    setSessionPin(db, 'ses_shared', '/repo', true, 'srv_remote')

    const pins = listSessionPins(db)
    expect(pins).toHaveLength(2)
    expect(pins.map((pin) => pin.serverId).sort()).toEqual(['local', 'srv_remote'])
  })

  it('upgrades legacy tables, keeps existing rows local and tolerates a second run', () => {
    const legacyDb = new Database(':memory:')
    createLegacyTable(legacyDb)
    legacyDb
      .prepare('INSERT INTO session_pins(session_id, directory, pinned_at) VALUES(?,?,?)')
      .run('ses_root', '/repo', 100)

    migration.up(legacyDb)
    setSessionPin(legacyDb, 'ses_root', '/repo', true, 'srv_x')
    migration.up(legacyDb)

    expect(tableColumns(legacyDb, 'session_pins')).toContain('server_id')
    expect(primaryKeyColumns(legacyDb, 'session_pins')).toEqual(['server_id', 'session_id', 'directory'])
    expect(countRows(legacyDb, 'session_pins')).toBe(2)
    expect(listSessionPins(legacyDb).map((pin) => pin.serverId).sort()).toEqual(['local', 'srv_x'])

    legacyDb.close()
  })

  it('applies without the session_pins table', () => {
    const standaloneDb = new Database(':memory:')

    expect(() => migration.up(standaloneDb)).not.toThrow()
    expect(() => migration.down(standaloneDb)).not.toThrow()

    standaloneDb.close()
  })

  it('removes remote rows and restores the legacy key when rolled back', () => {
    setSessionPin(db, 'ses_shared', '/repo', true)
    setSessionPin(db, 'ses_shared', '/repo', true, 'srv_x')
    setSessionPin(db, 'ses_other', '/repo', true, 'srv_x')

    expect(() => migration.down(db)).not.toThrow()

    expect(primaryKeyColumns(db, 'session_pins')).toEqual(['session_id', 'directory'])
    expect(tableColumns(db, 'session_pins')).not.toContain('server_id')
    expect(countRows(db, 'session_pins')).toBe(1)
    expect(db.prepare('SELECT session_id, directory, pinned_at FROM session_pins').all()).toEqual([
      { session_id: 'ses_shared', directory: '/repo', pinned_at: expect.any(Number) },
    ])
  })
})
