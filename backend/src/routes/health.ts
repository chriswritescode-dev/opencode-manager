import { Hono } from 'hono'
import type { Database } from 'bun:sqlite'
import { readFile } from 'fs/promises'
import { opencodeServerManager } from '../services/opencode-single-server'
import type { OpenCodeSupervisor } from '../services/opencode-supervisor'
import { compareParsedSemver, normalizeSemver, parseSemver } from '@opencode-manager/shared/utils'
import { githubFetch } from '../utils/github'
import { logger } from '../utils/logger'
import { SandboxRuntimeService } from '../services/sandbox/runtime'

const GITHUB_REPO_OWNER = 'chriswritescode-dev'
const GITHUB_REPO_NAME = 'opencode-manager'

interface CachedRelease {
  tagName: string
  htmlUrl: string
  name: string
  fetchedAt: number
}

let cachedRelease: CachedRelease | null = null
const CACHE_TTL_MS = 60 * 60 * 1000

async function fetchLatestRelease(): Promise<CachedRelease | null> {
  if (cachedRelease && Date.now() - cachedRelease.fetchedAt < CACHE_TTL_MS) {
    return cachedRelease
  }

  try {
    const response = await githubFetch(
      `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases/latest`,
    )

    if (!response.ok) {
      return cachedRelease
    }

    const data = await response.json() as { tag_name?: string; html_url?: string; name?: string }
    const tagName = data.tag_name ?? '0.0.0'
    const htmlUrl = data.html_url ?? ''
    const name = data.name ?? tagName

    cachedRelease = {
      tagName,
      htmlUrl,
      name,
      fetchedAt: Date.now()
    }

    return cachedRelease
  } catch {
    return cachedRelease
  }
}

/**
 * Resolves the OpenCode Manager version from the nearest package.json.
 *
 * Tries paths relative to the current module so it works both when running
 * from source (backend/src/...) and from the bundled output (backend/dist/...).
 */
async function readManagerVersion(): Promise<string | null> {
  const candidates = ['../../../package.json', '../../package.json', '../package.json']
  for (const candidate of candidates) {
    try {
      const packageUrl = new URL(candidate, import.meta.url)
      const packageJsonRaw = await readFile(packageUrl, 'utf-8')
      const packageJson = JSON.parse(packageJsonRaw) as { version?: unknown; name?: unknown }
      if (packageJson.name !== 'opencode-manager') continue
      return typeof packageJson.version === 'string' ? packageJson.version : null
    } catch {
      continue
    }
  }
  return null
}

const opencodeManagerVersionPromise = readManagerVersion()

export function createHealthRoutes(db: Database, openCodeSupervisor?: OpenCodeSupervisor) {
  const app = new Hono()

  app.get('/', async (c) => {
    try {
      const opencodeManagerVersion = await opencodeManagerVersionPromise
      const dbCheck = db.prepare('SELECT 1').get()
      const lifecycle = openCodeSupervisor
        ? openCodeSupervisor.getStatus()
        : null
      const opencodeHealthy = await opencodeServerManager.checkHealth()
      const startupError = lifecycle?.lastError ?? opencodeServerManager.getLastStartupError()

      const status = lifecycle?.state === 'recovering'
        ? 'degraded'
        : startupError && !opencodeHealthy
        ? 'unhealthy'
        : (dbCheck && opencodeHealthy ? 'healthy' : 'degraded')

      const response: Record<string, unknown> = {
        status,
        timestamp: new Date().toISOString(),
        database: dbCheck ? 'connected' : 'disconnected',
        opencode: opencodeHealthy ? 'healthy' : 'unhealthy',
        opencodePort: opencodeServerManager.getPort(),
        opencodeVersion: opencodeServerManager.getVersion(),
        opencodeMinVersion: opencodeServerManager.getMinVersion(),
        opencodeVersionSupported: opencodeServerManager.isVersionSupported(),
        opencodeManagerVersion,
        opencodeRestartPending: opencodeServerManager.isRestartPending(),
      }

      try {
        const runtimeStatus = new SandboxRuntimeService(db).getStatus()
        response.sandbox = {
          ...runtimeStatus,
          enforced: opencodeServerManager.isSandboxEnforced(),
        }
      } catch (error) {
        logger.error('Failed to collect sandbox status', error)
        response.sandbox = {
          available: false,
          enabled: false,
          enforced: opencodeServerManager.isSandboxEnforced(),
          reason: error instanceof Error ? error.message : 'sandbox status unavailable',
        }
      }

      if (lifecycle) {
        response.opencodeLifecycle = lifecycle
      }

      if (startupError && !opencodeHealthy) {
        response.error = startupError
      }

      return c.json(response, status === 'unhealthy' ? 503 : 200)
    } catch (error) {
      const opencodeManagerVersion = await opencodeManagerVersionPromise
      return c.json({
        status: 'unhealthy',
        timestamp: new Date().toISOString(),
        opencodeManagerVersion,
        error: error instanceof Error ? error.message : 'Unknown error'
      }, 503)
    }
  })

  app.get('/processes', async (c) => {
    try {
      const lifecycle = openCodeSupervisor
        ? openCodeSupervisor.getStatus()
        : null
      const opencodeHealthy = await opencodeServerManager.checkHealth()
       
      return c.json({
        opencode: {
          port: opencodeServerManager.getPort(),
          healthy: opencodeHealthy,
          lifecycle,
        },
        timestamp: new Date().toISOString()
      })
    } catch (error) {
      return c.json({
        error: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString()
      }, 500)
    }
  })

  app.get('/version', async (c) => {
    const currentVersion = await opencodeManagerVersionPromise
    const latestRelease = await fetchLatestRelease()

    if (!currentVersion) {
      return c.json({
        currentVersion: null,
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: null,
        releaseName: null
      })
    }

    if (!latestRelease) {
      return c.json({
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: null,
        releaseName: null
      })
    }

    const latestVersion = normalizeSemver(latestRelease.tagName)
    const currentParsed = parseSemver(currentVersion)
    const latestParsed = parseSemver(latestVersion)
    const isUpdateAvailable = currentParsed !== null
      && latestParsed !== null
      && compareParsedSemver(currentParsed, latestParsed) < 0

    return c.json({
      currentVersion,
      latestVersion,
      updateAvailable: isUpdateAvailable,
      releaseUrl: latestRelease.htmlUrl,
      releaseName: latestRelease.name
    })
  })

  return app
}
