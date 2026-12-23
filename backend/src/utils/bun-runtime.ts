import { compareParsedSemver, parseSemver } from '@opencode-manager/shared/utils'
import { logger } from './logger'

export const BUN_MIN_VERSION = '1.4.0'

function parseMinBunVersion() {
  const min = parseSemver(BUN_MIN_VERSION)
  if (!min) throw new Error(`BUN_MIN_VERSION is not a valid version: ${BUN_MIN_VERSION}`)
  return min
}

const BUN_MIN = parseMinBunVersion()

export function isSupportedBunVersion(version: string): boolean {
  const parsed = parseSemver(version)
  return parsed !== null && compareParsedSemver(parsed, BUN_MIN) >= 0
}

export function describeUnsupportedBunVersion(version: string): string {
  return `Bun ${version} is not supported; OpenCode Manager requires Bun >=${BUN_MIN_VERSION}. Upgrade with: bun upgrade`
}

function failUnsupportedBunRuntime(message: string): void {
  logger.error(message)
  process.exit(1)
}

export function enforceSupportedBunRuntime(
  version: string | undefined = process.versions.bun,
  onUnsupported: (message: string) => void = failUnsupportedBunRuntime,
): void {
  if (version === undefined) return
  if (isSupportedBunVersion(version)) return
  onUnsupported(describeUnsupportedBunVersion(version))
}
