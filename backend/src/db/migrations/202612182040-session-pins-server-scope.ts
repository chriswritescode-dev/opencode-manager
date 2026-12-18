import { selectTableColumns } from '../rows'
import type { Database } from 'bun:sqlite'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { Migration } from '../migration-runner'

const SERVER_ID_COLUMN = 'server_id'
const SESSION_PINS_TABLE = 'session_pins'
const SESSION_PINS_REBUILD_TABLE = 'session_pins_rebuild'
const SCOPED_PRIMARY_KEY = [SERVER_ID_COLUMN, 'session_id', 'directory']
const LEGACY_PRIMARY_KEY = ['session_id', 'directory']

function tableExists(db: Database, table: string): boolean {
  return Boolean(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table),
  )
}

function hasColumn(db: Database, table: string, column: string): boolean {
  return selectTableColumns(db, table).some((entry) => entry.name === column)
}

function primaryKeyColumns(db: Database, table: string): string[] {
  return selectTableColumns(db, table)
    .filter((column) => column.pk > 0)
    .sort((left, right) => left.pk - right.pk)
    .map((column) => column.name)
}

function matchesPrimaryKey(columns: string[], expected: string[]): boolean {
  return columns.length === expected.length && columns.every((column, index) => column === expected[index])
}

function addServerIdColumn(db: Database, table: string): void {
  if (!tableExists(db, table) || hasColumn(db, table, SERVER_ID_COLUMN)) {
    return
  }
  db.run(`ALTER TABLE ${table} ADD COLUMN server_id TEXT NOT NULL DEFAULT '${LOCAL_OPENCODE_SERVER_ID}'`)
}

function deleteRemoteRows(db: Database, table: string): void {
  if (!tableExists(db, table) || !hasColumn(db, table, SERVER_ID_COLUMN)) {
    return
  }
  db.run(`DELETE FROM ${table} WHERE ${SERVER_ID_COLUMN} <> '${LOCAL_OPENCODE_SERVER_ID}'`)
}

function rebuildSessionPinsForServers(db: Database): void {
  if (!tableExists(db, SESSION_PINS_TABLE) || !hasColumn(db, SESSION_PINS_TABLE, SERVER_ID_COLUMN)) {
    return
  }
  if (matchesPrimaryKey(primaryKeyColumns(db, SESSION_PINS_TABLE), SCOPED_PRIMARY_KEY)) {
    return
  }

  db.run(`DROP TABLE IF EXISTS ${SESSION_PINS_REBUILD_TABLE}`)
  db.run(`
    CREATE TABLE ${SESSION_PINS_REBUILD_TABLE} (
      session_id TEXT NOT NULL,
      directory TEXT NOT NULL,
      server_id TEXT NOT NULL DEFAULT '${LOCAL_OPENCODE_SERVER_ID}',
      pinned_at INTEGER NOT NULL,
      PRIMARY KEY (server_id, session_id, directory)
    )
  `)
  db.run(`
    INSERT INTO ${SESSION_PINS_REBUILD_TABLE}(session_id, directory, server_id, pinned_at)
    SELECT session_id, directory, ${SERVER_ID_COLUMN}, pinned_at FROM ${SESSION_PINS_TABLE}
  `)
  db.run(`DROP TABLE ${SESSION_PINS_TABLE}`)
  db.run(`ALTER TABLE ${SESSION_PINS_REBUILD_TABLE} RENAME TO ${SESSION_PINS_TABLE}`)
}

function rebuildSessionPinsForLocalSessions(db: Database): void {
  if (!tableExists(db, SESSION_PINS_TABLE)) {
    return
  }
  if (matchesPrimaryKey(primaryKeyColumns(db, SESSION_PINS_TABLE), LEGACY_PRIMARY_KEY)) {
    return
  }

  db.run(`DROP TABLE IF EXISTS ${SESSION_PINS_REBUILD_TABLE}`)
  db.run(`
    CREATE TABLE ${SESSION_PINS_REBUILD_TABLE} (
      session_id TEXT NOT NULL,
      directory TEXT NOT NULL,
      pinned_at INTEGER NOT NULL,
      PRIMARY KEY (session_id, directory)
    )
  `)
  const serverFilter = hasColumn(db, SESSION_PINS_TABLE, SERVER_ID_COLUMN)
    ? ` WHERE ${SERVER_ID_COLUMN} = '${LOCAL_OPENCODE_SERVER_ID}'`
    : ''
  db.run(`
    INSERT INTO ${SESSION_PINS_REBUILD_TABLE}(session_id, directory, pinned_at)
    SELECT session_id, directory, pinned_at FROM ${SESSION_PINS_TABLE}${serverFilter}
  `)
  db.run(`DROP TABLE ${SESSION_PINS_TABLE}`)
  db.run(`ALTER TABLE ${SESSION_PINS_REBUILD_TABLE} RENAME TO ${SESSION_PINS_TABLE}`)
}

const migration: Migration = {
  id: '202612182040-session-pins-server-scope',

  up(db) {
    addServerIdColumn(db, SESSION_PINS_TABLE)
    rebuildSessionPinsForServers(db)
  },

  down(db) {
    deleteRemoteRows(db, SESSION_PINS_TABLE)
    rebuildSessionPinsForLocalSessions(db)
  },
}

export default migration
