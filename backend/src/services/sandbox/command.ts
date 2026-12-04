import path from 'path'
import { createHash, createHmac } from 'crypto'
import { accessSync, constants, realpathSync, statSync } from 'fs'
import { lstat, readFile, realpath } from 'fs/promises'
import {
  ENV,
  getForgeWorktreesPath,
  getOpenCodeAgentTmpPath,
  getOpenCodeGlobalSkillsPath,
  getOpenCodeToolOutputPath,
  getOpenCodeWorktreesPath,
  getReposPath,
  getScheduleWorktreesPath,
} from '@opencode-manager/shared/config/env'
import { isPathWithinRoot } from '../../utils/fs-safe'
import { executeCommand, type ExecuteCommandResult } from '../../utils/process'
import { z } from 'zod'
import { parseJsonObject, parseJsonString, type JsonValue } from '@opencode-manager/shared/utils'

export const SESSION_SANDBOX_NAME_PATTERN = /^ocm-session-[0-9a-f]{12}$/

export const SANDBOX_DOCKER_DATA_GUEST_PATH = '/var/lib/docker'
export const SANDBOX_DOCKER_DATA_SIZE = '20G'

const SANDBOX_GIT_RESOLVE_TIMEOUT_MS = 10000

export function sessionSandboxName(rootSessionId: string): string {
  return `ocm-session-${createHash('sha256').update(rootSessionId).digest('hex').slice(0, 12)}`
}

export function sandboxDockerDataVolumeName(name: string): string {
  return `${name}-docker-data`
}

export type SandboxSecretSpec = {
  name: string
  envVar: string
  placeholder: string
  allowedHosts: string[]
  value: string
}

export type SandboxVmSpec = {
  name: string
  rootSessionId: string
  projectMounts: string[]
  cpus: number
  memoryMib: number
  secrets: SandboxSecretSpec[]
}

export function sandboxSecretEnvName(name: string): string {
  return `OCM_SECRET_${name}`
}

export function sandboxSecretPlaceholder(vmName: string, name: string): string {
  const secret = ENV.AUTH.SECRET
  if (secret.trim() === '') {
    throw new Error('AUTH_SECRET is required to derive sandbox secret placeholders')
  }
  return `ocm-secret-${createHmac('sha256', secret).update(vmName).update('\u0000').update(name).digest('hex').slice(0, 32)}`
}

function sortedSandboxSecrets(spec: SandboxVmSpec): SandboxSecretSpec[] {
  return [...spec.secrets].sort((left, right) => left.envVar.localeCompare(right.envVar))
}

export function buildSandboxSecretConf(spec: SandboxVmSpec): string {
  const conf: Record<string, JsonValue> = {}
  for (const secret of sortedSandboxSecrets(spec)) {
    conf[secret.envVar] = {
      value: { $msb_env: secret.envVar },
      placeholder: secret.placeholder,
      allow: [...secret.allowedHosts],
      substitution: { headers: true, query: false, body: false },
    }
  }
  return JSON.stringify(conf)
}

export function buildSandboxSecretEnv(spec: SandboxVmSpec) {
  return Object.fromEntries(spec.secrets.map((secret) => [secret.envVar, secret.value]))
}

export const SANDBOX_UNAVAILABLE_PREFIX = 'Sandbox enforcement is on but the sandbox is unavailable: '

const SANDBOX_PLAN_REQUEST_MARGIN_MS = 30000

const MSB_METRICS_SAMPLE_INTERVAL_MS = 1000

export function sandboxPlanTimeoutMs(): number {
  return ENV.SANDBOX.START_TIMEOUT_MS + SANDBOX_PLAN_REQUEST_MARGIN_MS
}

let cachedExecutablePath: string | null | undefined
let executableTrustValidator: ((candidate: string) => boolean) | null = null

export function overrideSandboxExecutableTrustValidator(validator: ((candidate: string) => boolean) | null): void {
  executableTrustValidator = validator
  resetSandboxExecutableCache()
}

function currentProcessOwner(): { uid: number; gid: number } | null {
  const getuid = process.getuid
  const getgid = process.getgid
  if (getuid === undefined || getgid === undefined) return null
  return { uid: getuid(), gid: getgid() }
}

function isWritableByManager(stat: { uid: number; gid: number; mode: number }): boolean {
  const owner = currentProcessOwner()
  if (owner !== null) {
    if (stat.uid === owner.uid && (stat.mode & 0o200) !== 0) return true
    if (stat.gid === owner.gid && (stat.mode & 0o020) !== 0) return true
  }
  return (stat.mode & 0o002) !== 0
}

function pathPrefixes(target: string): string[] {
  const resolved = path.resolve(target)
  const parts = resolved.split(path.sep).filter((part) => part !== '')
  const prefixes: string[] = []
  let current = path.parse(resolved).root
  for (const part of parts) {
    current = path.join(current, part)
    prefixes.push(current)
  }
  return prefixes
}

function isTrustedExecutablePath(candidate: string): boolean {
  if (executableTrustValidator !== null) {
    return executableTrustValidator(candidate)
  }
  let canonical: string
  try {
    canonical = realpathSync(candidate)
  } catch {
    return false
  }
  const roots = sandboxMountRoots()
  for (const target of [candidate, canonical]) {
    if (roots.some((root) => isPathWithinRoot(root, target))) {
      return false
    }
  }
  for (const target of new Set([candidate, canonical])) {
    for (const prefix of pathPrefixes(target)) {
      try {
        if (isWritableByManager(statSync(prefix))) {
          return false
        }
      } catch {
        return false
      }
    }
  }
  return true
}

function computeSandboxExecutablePath(): string | null {
  const configured = ENV.SANDBOX.MSB_PATH.trim()
  const candidates: string[] = []
  if (path.isAbsolute(configured)) {
    candidates.push(configured)
  } else {
    for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
      if (directory === '') continue
      candidates.push(path.join(directory, configured))
    }
  }
  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK)
    } catch {
      continue
    }
    if (isTrustedExecutablePath(candidate)) {
      return candidate
    }
  }
  return null
}

export function resolveSandboxExecutable(): string | null {
  if (cachedExecutablePath !== undefined) return cachedExecutablePath
  cachedExecutablePath = computeSandboxExecutablePath()
  return cachedExecutablePath
}

export function sandboxExecutablePath(): string {
  return resolveSandboxExecutable() ?? ENV.SANDBOX.MSB_PATH
}

export function resetSandboxExecutableCache(): void {
  cachedExecutablePath = undefined
}

export function buildSandboxVersionArgs(): string[] {
  return ['--version']
}

export function buildSandboxPullArgs(): string[] {
  return ['pull', ENV.SANDBOX.IMAGE]
}

export function buildSandboxPingArgs(name: string): string[] {
  return ['ping', name, '-q']
}

export function buildSandboxVerifyProvisionArgs(name: string): string[] {
  const uid = resolveSandboxExecUserUid()
  if (uid === null) return []
  return [
    'exec',
    name,
    '--no-tty',
    '-q',
    '-u',
    '0:0',
    '--',
    '/bin/sh',
    '-c',
    `getent passwd ${uid} >/dev/null`,
  ]
}

export function sandboxProjectRoots(): string[] {
  return [getReposPath(), getScheduleWorktreesPath(), getOpenCodeWorktreesPath(), getForgeWorktreesPath()]
}

export function sandboxMountRoots(): string[] {
  return [
    ...sandboxProjectRoots(),
    getOpenCodeToolOutputPath(),
    getOpenCodeGlobalSkillsPath(),
    getOpenCodeAgentTmpPath(),
  ]
}

export function sandboxVmMountRoots(spec: SandboxVmSpec): string[] {
  const roots: string[] = []
  for (const root of [
    ...spec.projectMounts,
    getOpenCodeToolOutputPath(),
    getOpenCodeGlobalSkillsPath(),
    getOpenCodeAgentTmpPath(),
  ]) {
    if (!roots.includes(root)) {
      roots.push(root)
    }
  }
  return roots
}

export function quoteForShell(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function buildSandboxDockerDataMountArg(name: string): string {
  return `${sandboxDockerDataVolumeName(name)}:${SANDBOX_DOCKER_DATA_GUEST_PATH}:kind=disk,size=${SANDBOX_DOCKER_DATA_SIZE}`
}

function parseSandboxNamedMountSpec(spec: string) {
  const [name = '', guest = ''] = spec.split(':')
  return { name, guest }
}

export function buildSandboxCreateArgs(
  spec: SandboxVmSpec,
  options: { replace?: boolean; secretConfPath?: string } = {},
): string[] {
  const tmpfsSizeMib = resolveSandboxRuntimeTmpfsSizeMib(spec.memoryMib)
  if (tmpfsSizeMib === null) throw new Error('sandbox memory must be positive to size the runtime tmpfs')
  const workdir = spec.projectMounts[0]
  if (workdir === undefined) throw new Error('sandbox VM spec must include at least one project mount')
  return [
    'run',
    '-d',
    ...(options.replace === true ? ['--replace'] : []),
    '--name',
    spec.name,
    '--label',
    'ocm.managed=true',
    '--label',
    `ocm.net=${ENV.SANDBOX.NET}`,
    '--label',
    `ocm.session=${spec.rootSessionId}`,
    '-m',
    `${spec.memoryMib}M`,
    '-c',
    String(spec.cpus),
    '--net',
    ENV.SANDBOX.NET,
    '-u',
    resolveSandboxExecUser(),
    ...sandboxVmMountRoots(spec).flatMap((root) => ['--mount-dir', `${root}:${root}`]),
    '--mount-named',
    buildSandboxDockerDataMountArg(spec.name),
    '--tmpfs',
    `/tmp:${tmpfsSizeMib}M`,
    '-w',
    workdir,
    '--entrypoint',
    '/usr/bin/env',
    '--shell',
    '/bin/sh',
    ...(options.secretConfPath !== undefined ? ['--secret-conf', options.secretConfPath] : []),
    ENV.SANDBOX.IMAGE,
    '--',
    'sleep',
    'infinity',
  ]
}

export function buildSandboxInspectArgs(name: string): string[] {
  return ['inspect', name, '--format', 'json']
}

export function buildSandboxRemoveArgs(name: string): string[] {
  return ['rm', '--force', name]
}

export function buildSandboxListArgs(): string[] {
  return ['ls', '--format', 'json']
}

export function buildSandboxStartArgs(name: string): string[] {
  return ['start', name]
}

export function buildSandboxStopArgs(name: string): string[] {
  return ['stop', name]
}

export function buildSandboxVolumeRemoveArgs(volume: string): string[] {
  return ['volume', 'rm', volume]
}

export function buildSandboxStopManagedArgs(): string[] {
  return ['stop', '--label', 'ocm.managed=true']
}

export function buildSandboxModifySecretArgs(name: string, secret: SandboxSecretSpec): string[] {
  return ['modify', name, '--secret', `${secret.envVar}@${secret.allowedHosts.join(',')}`]
}

export type SandboxNetworkPolicyRule = {
  direction: string
  destination: JsonValue
  protocols: JsonValue[]
  ports: JsonValue[]
  action: string
}

export type SandboxNetworkPolicy = {
  default_egress: string
  default_ingress: string
  rules: SandboxNetworkPolicyRule[]
}

const SUPPORTED_SANDBOX_NETWORK_PROFILES = new Set(['public', 'private', 'host'])
const TERMINAL_SANDBOX_NETWORK_PROFILES = new Set(['all', 'none'])

function stableJson(value: JsonValue | undefined): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(',')}]`
  }
  const record = parseJsonObject(value)
  if (record !== null) {
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
      .join(',')}}`
  }
  return String(JSON.stringify(value))
}

export function resolveExpectedSandboxNetworkPolicy(netProfile: string): SandboxNetworkPolicy | null {
  const tokens = netProfile.split(',').map((token) => token.trim()).filter((token) => token !== '')
  if (tokens.length === 0) {
    return null
  }
  const groups: string[] = []
  for (const token of tokens) {
    if (TERMINAL_SANDBOX_NETWORK_PROFILES.has(token)) {
      return null
    }
    if (!SUPPORTED_SANDBOX_NETWORK_PROFILES.has(token)) {
      return null
    }
    if (!groups.includes(token)) {
      groups.push(token)
    }
  }
  return {
    default_egress: 'deny',
    default_ingress: 'allow',
    rules: [
      { direction: 'egress', destination: { group: 'host' }, protocols: ['udp', 'tcp'], ports: [{ start: 53, end: 53 }], action: 'allow' },
      ...groups.map((group) => ({ direction: 'egress', destination: { group }, protocols: [], ports: [], action: 'allow' })),
    ],
  }
}

function canonicalSandboxNetworkRuleKey(rule: JsonValue): string | null {
  const record = parseJsonObject(rule)
  if (record === null) return null
  const direction = parseJsonString(record.direction)
  const action = parseJsonString(record.action)
  if (direction === null || action === null) return null
  if (!Array.isArray(record.protocols) || !Array.isArray(record.ports)) return null
  const protocols = [...record.protocols].map(String).sort().join(',')
  const ports = [...record.ports].map(String).sort().join(',')
  return `${direction}|${stableJson(record.destination)}|${protocols}|${ports}|${action}`
}

export function sandboxNetworkPolicyMismatch(inspected: JsonValue | undefined, expected: SandboxNetworkPolicy): string | null {
  const policy = parseJsonObject(inspected)
  const defaultEgress = policy === null ? null : parseJsonString(policy.default_egress)
  const defaultIngress = policy === null ? null : parseJsonString(policy.default_ingress)
  if (policy === null || defaultEgress === null || defaultIngress === null) {
    return 'sandbox network policy is missing or malformed'
  }
  if (defaultEgress !== expected.default_egress) {
    return `sandbox network default_egress ${defaultEgress} does not match the deny policy required by the configured network profile; unrestricted egress is not allowed`
  }
  if (defaultIngress !== expected.default_ingress) {
    return `sandbox network default_ingress ${defaultIngress} does not match the configured network profile`
  }
  if (!Array.isArray(policy.rules)) {
    return 'sandbox network policy is missing or malformed'
  }
  const inspectedKeys: string[] = []
  for (const rule of policy.rules) {
    const key = canonicalSandboxNetworkRuleKey(rule)
    if (key === null) {
      return 'sandbox network policy contains a rule that does not match the configured network profile'
    }
    inspectedKeys.push(key)
  }
  const expectedKeys = expected.rules.map((rule) => {
    const key = canonicalSandboxNetworkRuleKey(rule)
    return key === null ? `unexpected:${stableJson(rule)}` : key
  })
  if (inspectedKeys.length !== expectedKeys.length) {
    return `sandbox network policy rules do not match the configured network profile (expected ${expectedKeys.length}, found ${inspectedKeys.length})`
  }
  const sortedInspected = [...inspectedKeys].sort()
  const sortedExpected = [...expectedKeys].sort()
  for (let index = 0; index < sortedExpected.length; index++) {
    if (sortedInspected[index] !== sortedExpected[index]) {
      return 'sandbox network policy contains a rule that does not match the configured network profile'
    }
  }
  return null
}

function canonicalExpectedAllowedHost(host: string): string {
  return host.startsWith('*.') ? `wildcard|${host.slice(2)}` : `exact|${host}`
}

function canonicalInspectedAllowedHost(entry: JsonValue): string | null | undefined {
  if (entry === 'any') return null
  const record = parseJsonObject(entry)
  if (record === null) return undefined
  const exact = parseJsonString(record.exact) ?? parseJsonString(record.Exact)
  if (exact !== null) {
    return `exact|${exact.toLowerCase()}`
  }
  const wildcardValue = record.wildcard ?? record.Wildcard
  const wildcardString = parseJsonString(wildcardValue)
  const wildcardRecord = parseJsonObject(wildcardValue)
  const wildcard =
    wildcardString ??
    (wildcardRecord === null
      ? null
      : parseJsonString(wildcardRecord.domain) ?? parseJsonString(wildcardRecord.suffix))
  if (wildcard !== null) {
    return `wildcard|${wildcard.toLowerCase().replace(/^\*\./, '')}`
  }
  return undefined
}

function sandboxSecretEntryMismatch(entry: JsonValue, secret: SandboxSecretSpec): string | null {
  const record = parseJsonObject(entry)
  if (record === null) return `sandbox secret ${secret.envVar} is malformed`
  const value = record.value
  if (value !== undefined && value !== null && parseJsonString(value) !== '') {
    return `sandbox secret ${secret.envVar} must not carry a value`
  }
  const source = parseJsonObject(record.source)
  if (source === null || parseJsonString(source.kind) !== 'env' || parseJsonString(source.var) !== secret.envVar) {
    return `sandbox secret ${secret.envVar} must come from the ${secret.envVar} environment variable`
  }
  if (parseJsonString(record.placeholder) !== secret.placeholder) {
    return `sandbox secret ${secret.envVar} does not match the expected placeholder`
  }
  if (!Array.isArray(record.allowed_hosts)) {
    return `sandbox secret ${secret.envVar} has malformed allowed hosts`
  }
  const inspectedHosts: string[] = []
  for (const hostEntry of record.allowed_hosts) {
    const canonical = canonicalInspectedAllowedHost(hostEntry)
    if (canonical === null) {
      return `sandbox secret ${secret.envVar} must not allow any host`
    }
    if (canonical === undefined) {
      return `sandbox secret ${secret.envVar} has malformed allowed hosts`
    }
    inspectedHosts.push(canonical)
  }
  const expectedHosts = secret.allowedHosts.map(canonicalExpectedAllowedHost)
  if (
    inspectedHosts.length !== expectedHosts.length ||
    [...inspectedHosts].sort().join('\n') !== [...expectedHosts].sort().join('\n')
  ) {
    return `sandbox secret ${secret.envVar} allowed hosts do not match the expected hosts`
  }
  const substitution = parseJsonObject(record.substitution)
  if (
    substitution === null ||
    substitution.headers !== true ||
    substitution.query === true ||
    substitution.body === true
  ) {
    return `sandbox secret ${secret.envVar} must substitute only HTTPS request headers`
  }
  if (record.passthrough_hosts !== undefined && record.passthrough_hosts !== null) {
    if (!Array.isArray(record.passthrough_hosts) || record.passthrough_hosts.length > 0) {
      return `sandbox secret ${secret.envVar} must not pass through any host`
    }
  }
  if (record.require_tls_identity === false) {
    return `sandbox secret ${secret.envVar} must require the TLS identity`
  }
  return null
}

export function sandboxSecretsMismatch(inspected: JsonValue | undefined, spec: SandboxVmSpec): string | null {
  const expected = sortedSandboxSecrets(spec)
  if (expected.length === 0) {
    if (inspected === undefined || inspected === null) return null
    const record = parseJsonObject(inspected)
    if (record === null || !Array.isArray(record.secrets)) {
      return 'sandbox configuration network.secrets is malformed'
    }
    if (record.secrets.length > 0) {
      return 'sandbox configuration network.secrets must be empty'
    }
    return null
  }
  const record = parseJsonObject(inspected)
  if (record === null || !Array.isArray(record.secrets)) {
    return 'sandbox configuration network.secrets is malformed'
  }
  const entries = new Map<string, JsonValue>()
  for (const entry of record.secrets) {
    const entryRecord = parseJsonObject(entry)
    const envVar = entryRecord === null ? null : parseJsonString(entryRecord.env_var)
    if (entryRecord === null || envVar === null) {
      return 'sandbox configuration network.secrets contains a malformed entry'
    }
    if (entries.has(envVar)) {
      return `sandbox secret ${envVar} is duplicated`
    }
    entries.set(envVar, entry)
  }
  if (entries.size !== expected.length) {
    return `sandbox network secrets do not match the expected set (expected ${expected.length}, found ${entries.size})`
  }
  for (const secret of expected) {
    const entry = entries.get(secret.envVar)
    if (entry === undefined) {
      return `sandbox secret ${secret.envVar} is missing`
    }
    const mismatch = sandboxSecretEntryMismatch(entry, secret)
    if (mismatch !== null) return mismatch
  }
  return null
}

export function parseMemoryMib(value: string): number | null {
  const match = /^(\d+(?:\.\d+)?)([gGmM])?$/.exec(value.trim())
  if (match === null) return null
  const number = Number(match[1])
  if (!Number.isFinite(number) || number < 0) return null
  const unit = match[2]
  if (unit === undefined || unit === 'M' || unit === 'm') return Math.floor(number)
  return Math.floor(number * 1024)
}

export function resolveSandboxRuntimeTmpfsSizeMib(memoryMib: JsonValue | undefined): number | null {
  const parsed = z.number().finite().positive().safeParse(memoryMib)
  if (!parsed.success) return null
  return Math.min(512, Math.max(1, Math.floor(parsed.data / 4)))
}

type SandboxCreateArgs = {
  name: string
  labels: Record<string, string>
  memory: string
  cpus: number
  user: string
  mountDirs: string[]
  namedMounts: { name: string; guest: string }[]
  workdir: string
  entrypoint: string[]
  shell: string
  image: string
  cmd: string[]
}

export type SandboxMountOptions = {
  readonly?: boolean
  noexec?: boolean
  nosuid?: boolean
  nodev?: boolean
}

export type SandboxCanonicalBindMount = {
  type: 'Bind'
  host: string
  guest: string
  options: SandboxMountOptions
  stat_virtualization: string
  host_permissions: string
  follow_root_symlinks: boolean
  quota_mib: number | null
}

export type SandboxCanonicalNamedMount = {
  type: 'Named'
  name: string
  guest: string
  options: SandboxMountOptions
  stat_virtualization: string
  host_permissions: string
  follow_root_symlinks: boolean
}

export type SandboxCanonicalMount = SandboxCanonicalBindMount | SandboxCanonicalNamedMount

export type SandboxCanonicalSpec = {
  name: string
  image: { Oci: { reference: string } }
  resources: {
    cpus: number
    memory_mib: number | null
    max_cpus: number
    max_memory_mib: number | null
  }
  runtime: {
    workdir: string
    shell: string
    scripts: Record<string, JsonValue>
    entrypoint: string[]
    cmd: string[]
    hostname: null
    user: string
    log_level: null
    metrics_sample_interval_ms: number
    disable_metrics_sample: boolean
  }
  env: JsonValue[]
  labels: Record<string, string>
  rlimits: JsonValue[]
  mounts: SandboxCanonicalMount[]
  patches: JsonValue[]
  network: { enabled: boolean; ports: JsonValue[] }
  init: null
  pull_policy: string
  security_profile: string
  lifecycle: { ephemeral: boolean; max_duration_secs: null; idle_timeout_secs: null }
}

function parseSandboxCreateArgs(args: string[]): SandboxCreateArgs {
  const labels: Record<string, string> = {}
  const mountDirs: string[] = []
  const namedMounts: Array<{ name: string; guest: string }> = []
  let name = ''
  let memory = ''
  let cpus = 0
  let user = ''
  let workdir = ''
  let entrypoint: string[] = []
  let shell = ''
  let image = ''
  let cmd: string[] = []
  for (let i = 1; i < args.length; i++) {
    const token = args[i]!
    if (token === '--') {
      cmd = args.slice(i + 1)
      break
    }
    const value = args[i + 1]
    switch (token) {
      case '--name': name = value ?? ''; i += 1; break
      case '--label': {
        if (value !== undefined) {
          const separator = value.indexOf('=')
          if (separator >= 0) labels[value.slice(0, separator)] = value.slice(separator + 1)
        }
        i += 1
        break
      }
      case '-m': memory = value ?? ''; i += 1; break
      case '-c': cpus = Number(value); i += 1; break
      case '--net': i += 1; break
      case '--tmpfs': i += 1; break
      case '-u': user = value ?? ''; i += 1; break
      case '--mount-dir': if (value !== undefined) mountDirs.push(value); i += 1; break
      case '--mount-named': if (value !== undefined) namedMounts.push(parseSandboxNamedMountSpec(value)); i += 1; break
      case '-w': workdir = value ?? ''; i += 1; break
      case '--entrypoint': if (value !== undefined) entrypoint = [value]; i += 1; break
      case '--shell': if (value !== undefined) shell = value; i += 1; break
      case '--secret-conf': i += 1; break
      case '-d': break
      default:
        if (image === '' && !token.startsWith('-')) image = token
    }
  }
  return { name, labels, memory, cpus, user, mountDirs, namedMounts, workdir, entrypoint, shell, image, cmd }
}

export function buildCanonicalSandboxSpec(spec: SandboxVmSpec): SandboxCanonicalSpec {
  const args = parseSandboxCreateArgs(buildSandboxCreateArgs(spec))
  const memoryMib = parseMemoryMib(args.memory)
  const bindMounts: SandboxCanonicalBindMount[] = args.mountDirs.map((mountSpec) => {
    const separator = mountSpec.indexOf(':')
    const host = separator >= 0 ? mountSpec.slice(0, separator) : mountSpec
    const guest = separator >= 0 ? mountSpec.slice(separator + 1) : mountSpec
    return {
      type: 'Bind',
      host,
      guest,
      options: { readonly: false, noexec: false, nosuid: false, nodev: false },
      stat_virtualization: 'strict',
      host_permissions: 'private',
      follow_root_symlinks: false,
      quota_mib: null,
    }
  })
  const namedMounts: SandboxCanonicalNamedMount[] = args.namedMounts.map((mount) => ({
    type: 'Named',
    name: mount.name,
    guest: mount.guest,
    options: { readonly: false, noexec: false, nosuid: false, nodev: false },
    stat_virtualization: 'strict',
    host_permissions: 'private',
    follow_root_symlinks: false,
  }))
  return {
    name: args.name,
    image: {
      Oci: {
        reference: args.image,
      },
    },
    resources: {
      cpus: args.cpus,
      memory_mib: memoryMib,
      max_cpus: args.cpus,
      max_memory_mib: memoryMib,
    },
    runtime: {
      workdir: args.workdir,
      shell: args.shell,
      scripts: {},
      entrypoint: args.entrypoint,
      cmd: args.cmd,
      hostname: null,
      user: args.user,
      log_level: null,
      metrics_sample_interval_ms: MSB_METRICS_SAMPLE_INTERVAL_MS,
      disable_metrics_sample: false,
    },
    env: [],
    labels: args.labels,
    rlimits: [],
    mounts: [...bindMounts, ...namedMounts],
    patches: [],
    network: { enabled: true, ports: [] },
    init: null,
    pull_policy: 'IfMissing',
    security_profile: 'default',
    lifecycle: { ephemeral: false, max_duration_secs: null, idle_timeout_secs: null },
  }
}

export async function resolveSandboxWorkDirectory(directory: string): Promise<string | null> {
  let resolvedDirectory: string
  try {
    resolvedDirectory = await realpath(directory)
  } catch {
    return null
  }

  for (const root of sandboxProjectRoots()) {
    let resolvedRoot: string
    try {
      resolvedRoot = await realpath(root)
    } catch {
      continue
    }
    const relative = path.relative(resolvedRoot, resolvedDirectory)
    if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
      return path.join(root, relative)
    }
  }

  return null
}

async function safeRealpath(target: string): Promise<string | null> {
  try {
    return await realpath(target)
  } catch {
    return null
  }
}

export async function resolveSessionSandboxMounts(locationDirectory: string): Promise<string[] | null> {
  const work = await resolveSandboxWorkDirectory(locationDirectory)
  if (work === null) return null

  let result: ExecuteCommandResult
  try {
    result = await executeCommand(
      ['git', '-C', work, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir'],
      { ignoreExitCode: true, silent: true, timeout: SANDBOX_GIT_RESOLVE_TIMEOUT_MS },
    )
  } catch {
    return [work]
  }
  if (result.exitCode !== 0) return [work]

  const lines = result.stdout.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  if (lines.length < 3) return [work]
  const top = await resolveSandboxWorkDirectory(lines[0]!)
  const gitDir = lines[1]!
  const common = await resolveSandboxWorkDirectory(lines[2]!)
  if (top === null || common === null) return null

  const resolvedTop = await safeRealpath(top)
  const resolvedWork = await safeRealpath(work)
  const resolvedGitDir = await safeRealpath(gitDir)
  const resolvedCommon = await safeRealpath(common)
  if (resolvedTop === null || resolvedWork === null || resolvedGitDir === null || resolvedCommon === null) return null
  if (!isPathWithinRoot(resolvedTop, resolvedWork)) return null

  const topGitPath = path.join(resolvedTop, '.git')
  const topGitStat = await lstat(topGitPath).catch(() => null)
  if (topGitStat === null || topGitStat.isSymbolicLink()) return null

  if (resolvedGitDir === resolvedCommon) {
    if (!topGitStat.isDirectory() || resolvedCommon !== topGitPath) return null
  } else {
    if (!topGitStat.isFile()) return null
    if (path.dirname(resolvedGitDir) !== path.join(resolvedCommon, 'worktrees')) return null
    let pointer: string
    try {
      pointer = (await readFile(path.join(resolvedGitDir, 'gitdir'), 'utf8')).trim()
    } catch {
      return null
    }
    const resolvedPointer = await safeRealpath(path.isAbsolute(pointer) ? pointer : path.join(resolvedGitDir, pointer))
    if (resolvedPointer === null || resolvedPointer !== topGitPath) return null
  }

  return isPathWithinRoot(top, common) ? [top] : [top, common]
}

export function resolveSandboxExecUser(): string {
  const configured = ENV.SANDBOX.EXEC_USER.trim()
  const owner = currentProcessOwner()
  if (/^\d+$/.test(configured)) {
    return owner === null ? configured : `${configured}:${owner.gid}`
  }
  if (/^\d+:\d+$/.test(configured)) {
    return configured
  }
  if (owner !== null) {
    return `${owner.uid}:${owner.gid}`
  }
  return configured
}

export function resolveSandboxExecUserUid(): number | null {
  const uid = resolveSandboxExecUser().split(':')[0]
  if (uid === undefined || !/^\d+$/.test(uid)) return null
  return Number(uid)
}

export function resolveSandboxExecUserGid(): number | null {
  const gid = resolveSandboxExecUser().split(':')[1]
  if (gid === undefined || !/^\d+$/.test(gid)) return null
  return Number(gid)
}

export function buildSandboxProvisionArgs(name: string): string[] {
  const uid = resolveSandboxExecUserUid()
  const gid = resolveSandboxExecUserGid()
  if (uid === null || gid === null) return []
  return [
    'exec',
    name,
    '--no-tty',
    '-q',
    '-u',
    '0:0',
    '--',
    '/bin/sh',
    '-c',
    `getent group ${gid} >/dev/null 2>&1 || echo 'ocm-exec:x:${gid}:' >> /etc/group; ` +
      `getent passwd ${uid} >/dev/null 2>&1 || { ` +
      `echo 'ocm-exec:x:${uid}:${gid}:Manager sandbox exec user:/home/ocm-agent:/bin/sh' >> /etc/passwd; ` +
      `grep -q '^ocm-exec:' /etc/shadow || echo 'ocm-exec:*:19000:0:99999:7:::' >> /etc/shadow; ` +
      `}; ` +
      `getent passwd ${uid} >/dev/null || exit 1; ` +
      `if getent group docker >/dev/null 2>&1; then ` +
      `usermod -aG docker "$(getent passwd ${uid} | cut -d: -f1)" || exit 1; ` +
      `fi`,
  ]
}

export function buildSandboxTrustCaArgs(name: string): string[] {
  const script = [
    'ca=/.msb/tls/ca.pem',
    'if [ ! -f "$ca" ] || ! command -v certutil >/dev/null 2>&1; then exit 0; fi',
    'mkdir -p "$HOME/.pki/nssdb" || exit 1',
    'if [ ! -f "$HOME/.pki/nssdb/cert9.db" ]; then certutil -N -d sql:"$HOME/.pki/nssdb" --empty-password || exit 1; fi',
    'certutil -A -d sql:"$HOME/.pki/nssdb" -n microsandbox-interception -t C,, -i "$ca"',
  ].join('; ')
  return ['exec', name, '--no-tty', '-q', '-u', resolveSandboxExecUser(), '--', '/bin/sh', '-c', script]
}
