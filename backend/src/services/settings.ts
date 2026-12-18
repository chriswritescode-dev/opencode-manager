import { Database } from 'bun:sqlite'
import { randomBytes } from 'node:crypto'
import { logger } from '../utils/logger'
import { z } from 'zod'
import { JsonValueSchema, parseJsonObject, parseJsonc } from '@opencode-manager/shared/utils'
import { encryptSecret } from '../utils/crypto'
import { deleteSecret, readEncryptedSecret, writeEncryptedSecret } from '../db/secrets'
import { ENV } from '@opencode-manager/shared/config/env'
import type {
  UserPreferences,
  SettingsResponse,
} from '../types/settings'
import {
  UserPreferencesSchema,
  DEFAULT_USER_PREFERENCES,
  DEFAULT_ACTIVITY_WINDOW_MINUTES,
  isActivityWindowMinutes,
  DEFAULT_TRANSCRIPT_VERBOSITY,
  isTranscriptVerbosity,
} from '../types/settings'
import { isColorThemeId, MANAGER_COLOR_THEME_ID } from '@opencode-manager/shared/themes'

const preferencesRowSchema = z.object({ preferences: z.string(), updated_at: z.number() })

const openCodePasswordStateRowSchema = z.object({
  value: z.string(),
  created_at: z.number(),
  updated_at: z.number(),
})

const CUSTOM_OPENCODE_SERVER_PASSWORD_KEY = 'opencode_server_password'
const MANAGED_OPENCODE_SERVER_PASSWORD_KEY = 'opencode_server_managed_password'

export type OpenCodeServerPasswordSource = 'db' | 'env' | 'managed'

interface OpenCodeServerPasswordState {
  value: string
  createdAt: number
  updatedAt: number
}


export class SettingsService {
  private static lastKnownGoodConfigContent: string | null = null

  constructor(private db: Database) {}

  initializeLastKnownGoodConfig(userId: string = 'default'): void {
    const settings = this.getSettings(userId)
    if (settings.preferences.lastKnownGoodConfig) {
      SettingsService.lastKnownGoodConfigContent = settings.preferences.lastKnownGoodConfig
      logger.info('Initialized last known good config from database')
    }
  }

  persistLastKnownGoodConfig(userId: string = 'default'): void {
    if (SettingsService.lastKnownGoodConfigContent) {
      this.updateSettings({ lastKnownGoodConfig: SettingsService.lastKnownGoodConfigContent }, userId)
      logger.info('Persisted last known good config to database')
    }
  }

  getLastKnownGoodConfig(): string | null {
    return SettingsService.lastKnownGoodConfigContent
  }

  getSettings(userId: string = 'default'): SettingsResponse {
    const parsedRow = preferencesRowSchema.safeParse(
      this.db
        .query('SELECT preferences, updated_at FROM user_preferences WHERE user_id = ?')
        .get(userId)
    )

    if (!parsedRow.success) {
      return {
        preferences: DEFAULT_USER_PREFERENCES,
        updatedAt: Date.now(),
      }
    }

    try {
      const parsed = parseJsonObject(JsonValueSchema.parse(parseJsonc(parsedRow.data.preferences))) ?? {}

      if (!isColorThemeId(parsed.colorTheme)) {
        parsed.colorTheme = MANAGER_COLOR_THEME_ID
      }

      if (!isActivityWindowMinutes(parsed.activityWindowMinutes)) {
        parsed.activityWindowMinutes = DEFAULT_ACTIVITY_WINDOW_MINUTES
      }

      if (!isTranscriptVerbosity(parsed.transcriptVerbosity)) {
        parsed.transcriptVerbosity = DEFAULT_TRANSCRIPT_VERBOSITY
      }

      const validated = UserPreferencesSchema.parse({
        ...DEFAULT_USER_PREFERENCES,
        ...parsed,
      })

      return {
        preferences: validated,
        updatedAt: parsedRow.data.updated_at,
      }
    } catch (error) {
      logger.error('Failed to parse user preferences, returning defaults', error)
      return {
        preferences: DEFAULT_USER_PREFERENCES,
        updatedAt: parsedRow.data.updated_at,
      }
    }
  }

  updateSettings(
    updates: Partial<UserPreferences>,
    userId: string = 'default'
  ): SettingsResponse {
    const current = this.getSettings(userId)
    const merged: UserPreferences = {
      ...current.preferences,
      ...updates,
    }

    const validated = UserPreferencesSchema.parse(merged)
    const updatedAt = Date.now()

    this.db
      .query(
        `INSERT INTO user_preferences (user_id, preferences, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           preferences = excluded.preferences,
           updated_at = excluded.updated_at`
      )
      .run(userId, JSON.stringify(validated), updatedAt)

    logger.info(`Updated preferences for user: ${userId}`)

    return {
      preferences: validated,
      updatedAt,
    }
  }

  resetSettings(userId: string = 'default'): SettingsResponse {
    this.db.query('DELETE FROM user_preferences WHERE user_id = ?').run(userId)

    logger.info(`Reset preferences for user: ${userId}`)

    return {
      preferences: DEFAULT_USER_PREFERENCES,
      updatedAt: Date.now(),
    }
  }

  saveLastKnownGoodConfig(rawContent: string): void {
    SettingsService.lastKnownGoodConfigContent = rawContent
    this.persistLastKnownGoodConfig()
    logger.info('Saved last known good config')
  }

  private readSecret(key: string): string | null {
    return readEncryptedSecret(this.db, key)
  }

  getOrCreateManagedOpenCodeServerPassword(): string {
    const existing = this.readSecret(MANAGED_OPENCODE_SERVER_PASSWORD_KEY)
    if (existing !== null) {
      return existing
    }

    const password = randomBytes(32).toString('base64url')
    const now = Date.now()
    this.db.prepare(`
      INSERT INTO app_secrets (key, value, created_at, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO NOTHING
    `).run(MANAGED_OPENCODE_SERVER_PASSWORD_KEY, encryptSecret(password), now, now)

    const stored = this.readSecret(MANAGED_OPENCODE_SERVER_PASSWORD_KEY)
    if (stored === null) {
      throw new Error('Failed to persist the managed OpenCode server password')
    }
    return stored
  }

  getOpenCodeServerPassword(): string {
    const stored = this.readSecret(CUSTOM_OPENCODE_SERVER_PASSWORD_KEY)
    if (stored !== null) {
      return stored
    }
    if (ENV.OPENCODE.SERVER_PASSWORD) {
      return ENV.OPENCODE.SERVER_PASSWORD
    }
    return this.getOrCreateManagedOpenCodeServerPassword()
  }

  getOpenCodeServerPasswordSource(): OpenCodeServerPasswordSource {
    if (this.readSecret(CUSTOM_OPENCODE_SERVER_PASSWORD_KEY) !== null) {
      return 'db'
    }
    return ENV.OPENCODE.SERVER_PASSWORD ? 'env' : 'managed'
  }

  getStoredOpenCodeServerPasswordState(): OpenCodeServerPasswordState | null {
    const row = openCodePasswordStateRowSchema.safeParse(
      this.db.prepare('SELECT value, created_at, updated_at FROM app_secrets WHERE key = ?').get(CUSTOM_OPENCODE_SERVER_PASSWORD_KEY)
    )
    if (!row.success) {
      return null
    }

    return {
      value: row.data.value,
      createdAt: row.data.created_at,
      updatedAt: row.data.updated_at,
    }
  }

  restoreOpenCodeServerPasswordState(state: OpenCodeServerPasswordState | null): void {
    if (!state) {
      this.clearOpenCodeServerPassword()
      return
    }

    this.db.prepare(`
      INSERT INTO app_secrets (key, value, created_at, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, created_at = excluded.created_at, updated_at = excluded.updated_at
    `).run(CUSTOM_OPENCODE_SERVER_PASSWORD_KEY, state.value, state.createdAt, state.updatedAt)
  }

  setOpenCodeServerPassword(password: string): void {
    writeEncryptedSecret(this.db, CUSTOM_OPENCODE_SERVER_PASSWORD_KEY, password)
  }

  clearOpenCodeServerPassword(): void {
    deleteSecret(this.db, CUSTOM_OPENCODE_SERVER_PASSWORD_KEY)
  }
}
