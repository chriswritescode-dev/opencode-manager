import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { Database } from 'bun:sqlite'
import { z } from 'zod'
import { createTestDatabase } from '../../test/helpers/test-database'
import { selectRow } from './rows'
import {
  deleteSessionPinsForServer,
  ensureSessionPinsTable,
  listSessionPins,
  setSessionPin,
} from './session-pins'

const TableNameRowSchema = z.object({ name: z.string() })

describe('session-pins', () => {
  let db: Database

  beforeEach(() => {
    db = createTestDatabase()
  })

  afterEach(() => {
    vi.useRealTimers()
    db.close()
  })

  describe('listSessionPins', () => {
    it('returns [] on a fresh db', () => {
      expect(listSessionPins(db)).toEqual([])
    })
  })

  describe('setSessionPin', () => {
    it('pinning returns array with the pin and defaults serverId to local', () => {
      const pins = setSessionPin(db, 'ses_1', '/w/a', true)
      expect(pins).toHaveLength(1)
      expect(pins[0]!.sessionId).toBe('ses_1')
      expect(pins[0]!.directory).toBe('/w/a')
      expect(pins[0]!.serverId).toBe('local')
      expect(pins[0]!.pinnedAt).toEqual(expect.any(Number))
    })

    it('pinning the same (sessionId, directory) twice does not create a duplicate', () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
      setSessionPin(db, 'ses_1', '/w/a', true)
      const firstPinnedAt = listSessionPins(db)[0]!.pinnedAt

      vi.setSystemTime(new Date('2026-01-01T00:00:01.000Z'))
      const second = setSessionPin(db, 'ses_1', '/w/a', true)
      expect(second).toHaveLength(1)
      expect(second[0]!.pinnedAt).toBeGreaterThan(firstPinnedAt)
    })

    it('same sessionId with different directory produces two distinct pins', () => {
      setSessionPin(db, 'ses_1', '/w/a', true)
      const pins = setSessionPin(db, 'ses_1', '/w/b', true)
      expect(pins).toHaveLength(2)
      expect(pins.map(p => p.directory).sort()).toEqual(['/w/a', '/w/b'])
    })

    it('same sessionId and directory on different servers produces distinct pins', () => {
      setSessionPin(db, 'ses_1', '/w/a', true)
      const pins = setSessionPin(db, 'ses_1', '/w/a', true, 'srv_remote')
      expect(pins).toHaveLength(2)
      expect(pins.map(p => p.serverId).sort()).toEqual(['local', 'srv_remote'])
    })

    it('unpinning removes only that pin', () => {
      setSessionPin(db, 'ses_1', '/w/a', true)
      setSessionPin(db, 'ses_1', '/w/b', true)

      const afterUnpin = setSessionPin(db, 'ses_1', '/w/a', false)
      expect(afterUnpin).toHaveLength(1)
      expect(afterUnpin[0]!.directory).toBe('/w/b')
    })

    it('unpinning removes only the matching server pin', () => {
      setSessionPin(db, 'ses_1', '/w/a', true)
      setSessionPin(db, 'ses_1', '/w/a', true, 'srv_remote')

      const afterUnpin = setSessionPin(db, 'ses_1', '/w/a', false, 'srv_remote')
      expect(afterUnpin).toHaveLength(1)
      expect(afterUnpin[0]!.serverId).toBe('local')
    })
  })

  describe('deleteSessionPinsForServer', () => {
    it('removes only pins for the given server', () => {
      setSessionPin(db, 'ses_1', '/w/a', true)
      setSessionPin(db, 'ses_2', '/w/b', true, 'srv_remote')
      setSessionPin(db, 'ses_3', '/w/c', true, 'srv_other')

      deleteSessionPinsForServer(db, 'srv_remote')

      const pins = listSessionPins(db)
      expect(pins).toHaveLength(2)
      expect(pins.map(p => p.serverId).sort()).toEqual(['local', 'srv_other'])
    })

    it('does nothing when the session_pins table is missing', () => {
      db.run('DROP TABLE session_pins')

      expect(() => deleteSessionPinsForServer(db, 'srv_remote')).not.toThrow()
    })
  })

  describe('ensureSessionPinsTable', () => {
    it('recreates the table if dropped', () => {
      db.run('DROP TABLE session_pins')

      ensureSessionPinsTable(db)
      const table = selectRow(
        db,
        TableNameRowSchema,
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'session_pins'",
      )

      expect(table?.name).toBe('session_pins')
    })
  })
})
