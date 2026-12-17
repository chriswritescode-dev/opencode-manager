import type { Database } from 'bun:sqlite'
import { SecretKindSchema, type SecretEntry, type SecretKind } from '@opencode-manager/shared/schemas'
import { z } from 'zod'
import { GLOBAL_SECRETS_SCOPE_ID } from '../db/secrets-scope'
import { decryptSecret, encryptSecret } from '../utils/crypto'
import { logger } from '../utils/logger'

export class SecretsServiceError extends Error {
  constructor(message: string, public statusCode: number = 500) {
    super(message)
    this.name = 'SecretsServiceError'
  }
}

const secretValueRowSchema = z.object({
  kind: SecretKindSchema,
  repo_id: z.number().nullable(),
  environment: z.string(),
  name: z.string(),
  value: z.string(),
  agent_hidden: z.number(),
  allowed_hosts: z.string(),
})

const secretRowSchema = secretValueRowSchema.extend({ updated_at: z.number() })

type SecretValueRow = z.infer<typeof secretValueRowSchema>

type SecretRow = z.infer<typeof secretRowSchema>

export interface ResolvedSecretValues {
  secrets: Record<string, string>
  vars: Record<string, string>
  hidden: Record<string, string[]>
}

function parseAllowedHosts(row: SecretValueRow): string[] | null {
  try {
    const parsed = z.array(z.string()).safeParse(JSON.parse(row.allowed_hosts))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export class SecretsService {
  constructor(private readonly db: Database) {}

  list(kind: SecretKind, repoId: number | null): SecretEntry[] {
    return this.selectRows(kind, repoId).map((row) => this.toEntry(kind, row))
  }

  set(
    kind: SecretKind,
    repoId: number | null,
    environment: string | null,
    name: string,
    value: string,
    hidden?: { agentHidden: boolean; allowedHosts: string[] },
  ): void {
    const normalizedEnvironment = environment ?? ''
    if (repoId === null && normalizedEnvironment !== '') {
      throw new SecretsServiceError('Environments are only supported for repository secrets', 400)
    }
    if (kind === 'variable' && hidden?.agentHidden) {
      throw new SecretsServiceError('Only secrets can be hidden from agents', 400)
    }

    const now = Date.now()
    const storedValue = kind === 'secret' ? encryptSecret(value) : value

    this.db
      .prepare(
        `INSERT INTO secrets (kind, repo_id, environment, name, value, agent_hidden, allowed_hosts, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
         ON CONFLICT(kind, COALESCE(repo_id, ${GLOBAL_SECRETS_SCOPE_ID}), environment, name) DO UPDATE SET
           value = excluded.value,
           agent_hidden = CASE WHEN ?9 = 1 THEN excluded.agent_hidden ELSE secrets.agent_hidden END,
           allowed_hosts = CASE WHEN ?9 = 1 THEN excluded.allowed_hosts ELSE secrets.allowed_hosts END,
           updated_at = excluded.updated_at`,
      )
      .run(
        kind,
        repoId,
        normalizedEnvironment,
        name,
        storedValue,
        hidden?.agentHidden ? 1 : 0,
        JSON.stringify(hidden?.allowedHosts ?? []),
        now,
        hidden === undefined ? 0 : 1,
      )
  }

  delete(kind: SecretKind, repoId: number | null, environment: string | null, name: string): boolean {
    const result = this.db
      .prepare('DELETE FROM secrets WHERE kind = ? AND repo_id IS ? AND environment = ? AND name = ?')
      .run(kind, repoId, environment ?? '', name)

    return result.changes > 0
  }

  resolveValues(repoId: number, environment: string | null): ResolvedSecretValues {
    const rows: SecretValueRow[] = secretValueRowSchema.array().parse(
      this.db
        .prepare(
          `SELECT kind, repo_id, environment, name, value, agent_hidden, allowed_hosts FROM secrets
           WHERE repo_id IS NULL OR repo_id = ?
           ORDER BY CASE WHEN repo_id IS NULL THEN 0 WHEN environment = '' THEN 1 ELSE 2 END`,
        )
        .all(repoId),
    )

    const secrets: Record<string, string> = {}
    const vars: Record<string, string> = {}
    const hidden: Record<string, string[]> = {}

    for (const row of rows) {
      if (row.repo_id !== null && row.environment !== '' && row.environment !== environment) {
        continue
      }

      if (row.kind === 'secret') {
        try {
          secrets[row.name] = decryptSecret(row.value)
        } catch {
          logger.warn(`Skipping secret "${row.name}" because it could not be decrypted`)
          continue
        }

        if (row.agent_hidden === 1) {
          const allowedHosts = parseAllowedHosts(row)
          if (allowedHosts === null) {
            logger.warn(`Withholding secret "${row.name}" from agents because its allowed hosts are invalid`)
          }
          hidden[row.name] = allowedHosts ?? []
        } else {
          delete hidden[row.name]
        }
      } else {
        vars[row.name] = row.value
      }
    }

    return { secrets, vars, hidden }
  }

  private selectRows(kind: SecretKind, repoId: number | null): SecretRow[] {
    return secretRowSchema.array().parse(
      this.db
        .prepare(
          'SELECT kind, repo_id, environment, name, value, agent_hidden, allowed_hosts, updated_at FROM secrets WHERE kind = ? AND repo_id IS ? ORDER BY name',
        )
        .all(kind, repoId),
    )
  }

  private toEntry(kind: SecretKind, row: SecretRow): SecretEntry {
    const entry: SecretEntry = {
      name: row.name,
      environment: row.environment === '' ? null : row.environment,
      updatedAt: row.updated_at,
    }
    if (kind === 'variable') {
      entry.value = row.value
      return entry
    }
    entry.agentHidden = row.agent_hidden === 1
    entry.allowedHosts = parseAllowedHosts(row) ?? []
    return entry
  }
}
