import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from 'child_process'
import { once } from 'events'
import { mkdir, mkdtemp, rm } from 'fs/promises'
import { createServer } from 'net'
import { randomBytes } from 'crypto'
import os from 'os'
import path from 'path'
import { z } from 'zod'
import { buildOpenCodeBasicAuth, isSameOpenCodeMajor, isSupportedOpenCodeVersion, type OpenCodeApi } from '@opencode-manager/shared/opencode'
import { OPENCODE_SERVICE_SERVE_ARGS, getOpenCodeServiceRegistrationPath, writeOpenCodeServiceSettings } from '../../src/services/opencode-service-mode'

const VERSION_TIMEOUT_MS = 5000
const SERVE_READY_TIMEOUT_MS = 60000
const SERVE_POLL_INTERVAL_MS = 250
const PLUGIN_LOAD_TIMEOUT_MS = 30000
const PLUGIN_POLL_INTERVAL_MS = 100
const RUN_TIMEOUT_MS = 90000
const STOP_TIMEOUT_MS = 5000
const KILL_CONFIRM_MS = 2000

const OPENCODE_BINARY_CANDIDATES = ['opencode', '/usr/local/bin/opencode', '/opt/opencode/bin/opencode']

const BoundPortSchema = z.object({ port: z.number() })

export type VersionProbe = (binary: string) => string | null

export type OpenCodeRunResult = {
  status: number | null
  stdout: string
  stderr: string
}

export type OpenCodeServe = {
  baseUrl: string
  password: string
  port: number
  homeDirectory: string
  configHome: string
  directories: OpenCodeServeDirectories
  readOutput: () => string
  terminate: () => Promise<void>
  stop: () => Promise<void>
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function waitForOpenCodePluginsLoaded(
  client: { api: OpenCodeApi },
  timeoutMs: number = PLUGIN_LOAD_TIMEOUT_MS,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  let lastFailure = 'no plugins reported'
  while (Date.now() < deadline) {
    try {
      const { data } = await client.api.plugin.list()
      if (data.length > 0) return
      lastFailure = 'no plugins reported'
    } catch (error) {
      lastFailure = String(error)
    }
    await delay(PLUGIN_POLL_INTERVAL_MS)
  }
  throw new Error(`OpenCode server plugins did not load within ${timeoutMs}ms: ${lastFailure}`)
}

export function readOpenCodeVersion(binary: string): string | null {
  const result = spawnSync(binary, ['--version'], { encoding: 'utf8', timeout: VERSION_TIMEOUT_MS })
  if (result.status !== 0) return null
  const match = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(`${result.stdout ?? ''}${result.stderr ?? ''}`)
  return match ? match[1]! : null
}

export function openCodeBinaryCandidates(): string[] {
  const configured = process.env.OPENCODE_BIN
  const candidates = configured !== undefined && configured.length > 0
    ? [configured, ...OPENCODE_BINARY_CANDIDATES]
    : [...OPENCODE_BINARY_CANDIDATES]
  return candidates
}

export function resolveOpenCode2Binary(
  candidates: string[] = openCodeBinaryCandidates(),
  probeVersion: VersionProbe = readOpenCodeVersion,
): string | null {
  for (const candidate of candidates) {
    const version = probeVersion(candidate)
    if (version && isSupportedOpenCodeVersion(version)) return candidate
  }
  return null
}

export function resolveGoalProbeBinary(): string | null {
  const configured = process.env.OPENCODE_GOAL_PROBE_BIN
  if (configured !== undefined && configured.length > 0) {
    const version = readOpenCodeVersion(configured)
    if (version && isSameOpenCodeMajor(version)) return configured
  }
  return resolveOpenCode2Binary()
}

export async function runOpenCodeStandalone(options: { cwd: string; env: NodeJS.ProcessEnv; message: string }): Promise<OpenCodeRunResult> {
  const binary = resolveOpenCode2Binary()
  if (!binary) throw new Error('no OpenCode 2 binary is available for the binary-backed test')
  return new Promise<OpenCodeRunResult>((resolve, reject) => {
    const child = spawn(binary, ['run', '--standalone', '--auto', '--format', 'json', options.message], {
      cwd: options.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: options.env,
    })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString()
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      resolve({ status: null, stdout, stderr })
    }, RUN_TIMEOUT_MS)
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ status: code, stdout, stderr })
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
  })
}

async function getFreePort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = BoundPortSchema.parse(server.address()).port
      server.close(() => resolve(port))
    })
  })
}

async function waitForServerInfo(baseUrl: string, password: string, child: ReturnType<typeof spawn>, readStderr: () => string): Promise<void> {
  const deadline = Date.now() + SERVE_READY_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`OpenCode server exited before becoming ready: ${readStderr()}`)
    }
    try {
      const response = await fetch(`${baseUrl}/api/info`, { headers: { Authorization: buildOpenCodeBasicAuth(password) } })
      if (response.ok) return
    } catch {
    }
    await delay(SERVE_POLL_INTERVAL_MS)
  }
  throw new Error(`OpenCode server did not become ready: ${readStderr()}`)
}

export type OpenCodeServeDirectories = {
  root: string
  homeDirectory: string
  configHome: string
  dataHome: string
  stateHome: string
  cacheHome: string
}

export type ServeSpawn = (binary: string, args: string[], options: SpawnOptions) => ChildProcess

export type OpenCodeServeOptions = {
  binary?: string
  env?: NodeJS.ProcessEnv
  service?: boolean
  directories?: OpenCodeServeDirectories
  password?: string
  port?: number
  spawnProcess?: ServeSpawn
}

export async function createOpenCodeServeDirectories(env: NodeJS.ProcessEnv = {}): Promise<OpenCodeServeDirectories> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ocm-opencode-serve-'))
  const directories: OpenCodeServeDirectories = {
    root,
    homeDirectory: env.HOME ?? path.join(root, 'home'),
    configHome: env.XDG_CONFIG_HOME ?? path.join(root, 'config'),
    dataHome: env.XDG_DATA_HOME ?? path.join(root, 'data'),
    stateHome: env.XDG_STATE_HOME ?? path.join(root, 'state'),
    cacheHome: env.XDG_CACHE_HOME ?? path.join(root, 'cache'),
  }
  for (const directory of [directories.homeDirectory, directories.configHome, directories.dataHome, directories.stateHome, directories.cacheHome]) {
    await mkdir(directory, { recursive: true })
  }
  return directories
}

export async function startOpenCodeServe(options: OpenCodeServeOptions = {}): Promise<OpenCodeServe> {
  const binary = options.binary ?? resolveOpenCode2Binary()
  if (!binary) throw new Error('no OpenCode 2 binary is available for the binary-backed test')
  const ownsDirectories = options.directories === undefined
  const directories = options.directories ?? await createOpenCodeServeDirectories(options.env)
  const password = options.password ?? randomBytes(24).toString('base64url')
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    OPENCODE_DISABLE_MODELS_FETCH: '1',
    ...options.env,
    HOME: directories.homeDirectory,
    XDG_CONFIG_HOME: directories.configHome,
    XDG_DATA_HOME: directories.dataHome,
    XDG_STATE_HOME: directories.stateHome,
    XDG_CACHE_HOME: directories.cacheHome,
    OPENCODE_SERVER_PASSWORD: password,
  }
  if (options.service) {
    await rm(getOpenCodeServiceRegistrationPath({ XDG_CONFIG_HOME: directories.configHome, XDG_STATE_HOME: directories.stateHome }), { force: true })
    await writeOpenCodeServiceSettings(path.join(directories.configHome, 'opencode'), password)
  }

  const port = options.port ?? await getFreePort()
  const args = options.service
    ? [...OPENCODE_SERVICE_SERVE_ARGS, '--port', String(port), '--hostname', '127.0.0.1']
    : ['serve', '--port', String(port), '--hostname', '127.0.0.1']
  const spawnProcess = options.spawnProcess ?? spawn
  const child = spawnProcess(binary, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  })
  let output = ''
  const appendOutput = (chunk: Buffer) => {
    output += chunk.toString()
  }
  child.stdout?.on('data', appendOutput)
  child.stderr?.on('data', appendOutput)

  const removeOwnedDirectories = async () => {
    if (ownsDirectories) await rm(directories.root, { recursive: true, force: true })
  }

  const baseUrl = `http://127.0.0.1:${port}`
  try {
    await waitForServerInfo(baseUrl, password, child, () => output)
  } catch (error) {
    child.kill('SIGKILL')
    await removeOwnedDirectories()
    throw error
  }

  const terminate = async (): Promise<void> => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM')
      await Promise.race([once(child, 'close'), delay(STOP_TIMEOUT_MS)])
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL')
        await Promise.race([once(child, 'close'), delay(KILL_CONFIRM_MS)])
      }
    }
  }

  return {
    baseUrl,
    password,
    port,
    homeDirectory: directories.homeDirectory,
    configHome: directories.configHome,
    directories,
    readOutput: () => output,
    terminate,
    stop: async () => {
      try {
        await terminate()
      } finally {
        await removeOwnedDirectories()
      }
    },
  }
}
