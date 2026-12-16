import { spawnSync } from 'child_process'
import { createWriteStream, promises as fs, readdirSync } from 'fs'
import os from 'os'
import path from 'path'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { z } from 'zod'
import {
  buildOpenCodeReleaseAsset,
  compareOpenCodeVersions,
  describeUnsupportedOpenCodeVersion,
  isStableOpenCodeVersion,
  isSupportedOpenCodeVersion,
  normalizeOpenCodeVersion,
  parseOpenCodeVersionOutput,
} from '@opencode-manager/shared/opencode'
import { mkdirSafe } from '../utils/fs-safe'
import { JsonValueSchema, parseJsonObject, parseJsonString } from '@opencode-manager/shared/utils'
import { getOpenCodeHome } from './opencode-home'

const OPENCODE_REGISTRY_URL = 'https://registry.npmjs.org/@opencode/cli'
const OPENCODE_VERSION_CACHE_TTL_MS = 5 * 60 * 1000
const OPENCODE_MUSL_LOADER_PREFIX = 'ld-musl-'

export class OpenCodeInstallError extends Error {
  readonly swapStarted: boolean

  constructor(message: string, swapStarted: boolean, options?: ErrorOptions) {
    super(message, options)
    this.name = 'OpenCodeInstallError'
    this.swapStarted = swapStarted
  }
}

export interface OpenCodeInstallTarget {
  platform: NodeJS.Platform
  arch: string
  musl: boolean
}

export interface OpenCodeRelease {
  version: string
  publishedAt: string | null
}

export interface InstallOpenCodeOptions {
  fetch?: typeof fetch
  homeDirectory?: string
  target?: OpenCodeInstallTarget
}

export interface OpenCodeRegistryOptions {
  fetch?: typeof fetch
  now?: () => number
}

const openCodeRegistrySchema = z.object({
  versions: z.record(z.string(), JsonValueSchema).optional(),
  time: z.record(z.string(), JsonValueSchema).optional(),
})

type OpenCodeRegistry = z.infer<typeof openCodeRegistrySchema>

interface CachedOpenCodeReleases {
  releases: OpenCodeRelease[]
  fetchedAt: number
}

let cachedOpenCodeReleases: CachedOpenCodeReleases | null = null

export function resolveOpenCodeBinaryPath(homeDirectory: string): string {
  const binaryName = process.platform === 'win32' ? 'opencode.exe' : 'opencode'
  return path.join(homeDirectory, '.opencode', 'bin', binaryName)
}

export function resolveOpenCodeInstallTarget(): OpenCodeInstallTarget {
  return {
    platform: process.platform,
    arch: process.arch,
    musl: process.platform === 'linux' && hasMuslLoader(),
  }
}

function hasMuslLoader(): boolean {
  try {
    return readdirSync('/lib').some((entry) => entry.startsWith(OPENCODE_MUSL_LOADER_PREFIX))
  } catch {
    return false
  }
}

function isInstallableOpenCodeVersion(version: string): boolean {
  return isStableOpenCodeVersion(version) && isSupportedOpenCodeVersion(version)
}

async function fetchOpenCodeRegistry(fetchFn: typeof fetch, url: string): Promise<OpenCodeRegistry> {
  const response = await fetchFn(url)
  if (!response.ok) {
    throw new Error(`Failed to fetch OpenCode releases: registry responded with HTTP ${response.status}`)
  }
  const registry = openCodeRegistrySchema.safeParse(await response.json())
  if (!registry.success) {
    throw new Error('Failed to fetch OpenCode releases: registry responded with an unexpected body')
  }
  return registry.data
}

export function clearOpenCodeVersionCache(): void {
  cachedOpenCodeReleases = null
}

export async function listOpenCodeVersions(options: OpenCodeRegistryOptions = {}): Promise<OpenCodeRelease[]> {
  const now = (options.now ?? Date.now)()
  if (cachedOpenCodeReleases && now - cachedOpenCodeReleases.fetchedAt < OPENCODE_VERSION_CACHE_TTL_MS) {
    return cachedOpenCodeReleases.releases
  }

  const registry = await fetchOpenCodeRegistry(options.fetch ?? fetch, OPENCODE_REGISTRY_URL)
  const publishedTimes = parseJsonObject(registry.time) ?? {}
  const releases = Object.keys(registry.versions ?? {})
    .filter(isInstallableOpenCodeVersion)
    .map((version) => ({
      version,
      publishedAt: parseJsonString(publishedTimes[version]),
    }))
    .sort((left, right) => compareOpenCodeVersions(right.version, left.version))

  cachedOpenCodeReleases = { releases, fetchedAt: now }
  return releases
}

async function downloadToFile(response: Response, filePath: string): Promise<void> {
  if (!response.body) throw new Error('OpenCode download returned an empty body')
  await pipeline(Readable.fromWeb(response.body), createWriteStream(filePath))
}

export async function installOpenCodeVersion(
  version: string,
  options: InstallOpenCodeOptions = {},
): Promise<string> {
  const requestedVersion = normalizeOpenCodeVersion(version)
  if (!isInstallableOpenCodeVersion(requestedVersion)) {
    throw new OpenCodeInstallError(`${describeUnsupportedOpenCodeVersion(version)}; refusing to install it`, false)
  }

  const fetchFn = options.fetch ?? fetch
  const homeDirectory = options.homeDirectory ?? getOpenCodeHome()
  const asset = buildOpenCodeReleaseAsset(requestedVersion, options.target ?? resolveOpenCodeInstallTarget())
  const binaryPath = resolveOpenCodeBinaryPath(homeDirectory)
  const stagingDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'opencode-install-'))

  let swapStarted = false

  try {
    const archivePath = path.join(stagingDirectory, asset.archive === 'zip' ? 'opencode.zip' : 'opencode.tar.gz')
    const response = await fetchFn(asset.url)
    if (!response.ok) {
      throw new Error(`Failed to download OpenCode ${requestedVersion} from ${asset.url}: HTTP ${response.status}`)
    }
    await downloadToFile(response, archivePath)

    const extraction = asset.archive === 'zip'
      ? spawnSync(process.platform === 'win32' ? 'tar' : 'unzip', process.platform === 'win32' ? ['-xf', archivePath, '-C', stagingDirectory] : ['-o', archivePath, '-d', stagingDirectory], { encoding: 'utf8' })
      : spawnSync('tar', ['-xzf', archivePath, '-C', stagingDirectory], { encoding: 'utf8' })
    if (extraction.error) {
      throw new Error(`Failed to extract the OpenCode ${requestedVersion} archive: ${extraction.error.message}`)
    }
    if (extraction.status !== 0) {
      throw new Error(`Failed to extract the OpenCode ${requestedVersion} archive: ${extraction.stderr || extraction.stdout}`)
    }

    const targetPlatform = options.target ?? resolveOpenCodeInstallTarget()
    const binaryName = targetPlatform.platform === 'win32' ? 'opencode.exe' : 'opencode'
    const stagedBinaryPath = path.join(stagingDirectory, binaryName)
    await fs.chmod(stagedBinaryPath, 0o755)

    const probe = spawnSync(stagedBinaryPath, ['--version'], { encoding: 'utf8' })
    const detectedVersion = parseOpenCodeVersionOutput(`${probe.stdout ?? ''}${probe.stderr ?? ''}`)
    if (detectedVersion !== requestedVersion) {
      throw new Error(`Downloaded OpenCode binary reports ${detectedVersion ?? 'no version'}; expected ${requestedVersion}`)
    }

    const binDirectory = path.dirname(binaryPath)
    await mkdirSafe(binDirectory)
    const pendingPath = path.join(binDirectory, `.opencode.ocm-tmp-${process.pid}-${Date.now()}`)
    swapStarted = true
    try {
      await fs.copyFile(stagedBinaryPath, pendingPath)
      await fs.chmod(pendingPath, 0o755)
      await fs.rename(pendingPath, binaryPath)
    } catch (error) {
      await fs.rm(pendingPath, { force: true }).catch(() => undefined)
      throw error
    }

    return binaryPath
  } catch (error) {
    if (error instanceof OpenCodeInstallError) throw error
    throw new OpenCodeInstallError(error instanceof Error ? error.message : String(error), swapStarted, { cause: error })
  } finally {
    await fs.rm(stagingDirectory, { recursive: true, force: true })
  }
}
