import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  BUN_MIN_VERSION,
  describeUnsupportedBunVersion,
  enforceSupportedBunRuntime,
  isSupportedBunVersion,
} from '../../src/utils/bun-runtime'

const REPO_ROOT = join(__dirname, '..', '..', '..')

const PackageManifestSchema = z.object({
  engines: z.object({
    bun: z.string(),
  }),
})

describe('Bun runtime policy', () => {
  it('pins the minimum supported Bun version', () => {
    expect(BUN_MIN_VERSION).toBe('1.4.0')
  })

  describe('isSupportedBunVersion', () => {
    it('rejects versions below the floor, prereleases of the floor, and malformed versions', () => {
      expect(isSupportedBunVersion('1.3.11')).toBe(false)
      expect(isSupportedBunVersion('1.3.14')).toBe(false)
      expect(isSupportedBunVersion('1.0.0')).toBe(false)
      expect(isSupportedBunVersion('0.9.0')).toBe(false)
      expect(isSupportedBunVersion('1.4.0-canary.1')).toBe(false)
      expect(isSupportedBunVersion('1.4.0-rc.1+build.5')).toBe(false)
      expect(isSupportedBunVersion('')).toBe(false)
      expect(isSupportedBunVersion('not-a-version')).toBe(false)
      expect(isSupportedBunVersion('1.4')).toBe(false)
      expect(isSupportedBunVersion('1.4.0_1')).toBe(false)
    })

    it('accepts versions at or above the floor, including later prereleases and build metadata', () => {
      expect(isSupportedBunVersion('1.4.0')).toBe(true)
      expect(isSupportedBunVersion('v1.4.0')).toBe(true)
      expect(isSupportedBunVersion(' 1.4.0 ')).toBe(true)
      expect(isSupportedBunVersion('1.4.0+build.1')).toBe(true)
      expect(isSupportedBunVersion('1.4.1-canary.1')).toBe(true)
      expect(isSupportedBunVersion('1.4.3')).toBe(true)
      expect(isSupportedBunVersion('1.5.0')).toBe(true)
      expect(isSupportedBunVersion('2.0.0')).toBe(true)
    })
  })

  it('describes unsupported versions with upgrade instructions', () => {
    const message = describeUnsupportedBunVersion('1.3.14')
    expect(message).toContain('1.3.14')
    expect(message).toContain('>=1.4.0')
    expect(message).toContain('bun upgrade')
  })

  describe('enforceSupportedBunRuntime', () => {
    it('is a no-op when the runtime version is undefined', () => {
      const onUnsupported = vi.fn()
      enforceSupportedBunRuntime(undefined, onUnsupported)
      expect(onUnsupported).not.toHaveBeenCalled()
    })

    it('is a no-op for supported versions', () => {
      const onUnsupported = vi.fn()
      enforceSupportedBunRuntime('1.4.0', onUnsupported)
      enforceSupportedBunRuntime('1.5.0', onUnsupported)
      expect(onUnsupported).not.toHaveBeenCalled()
    })

    it('reports unsupported versions', () => {
      const onUnsupported = vi.fn()
      enforceSupportedBunRuntime('1.3.14', onUnsupported)
      expect(onUnsupported).toHaveBeenCalledTimes(1)
      expect(onUnsupported).toHaveBeenCalledWith(describeUnsupportedBunVersion('1.3.14'))
    })
  })

  describe('manifest and entrypoint sync', () => {
    it('declares the Bun engine requirement in the root and backend manifests', () => {
      const expected = `>=${BUN_MIN_VERSION}`
      const rootManifest = PackageManifestSchema.parse(
        JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')),
      )
      const backendManifest = PackageManifestSchema.parse(
        JSON.parse(readFileSync(join(REPO_ROOT, 'backend', 'package.json'), 'utf8')),
      )
      expect(rootManifest.engines.bun).toBe(expected)
      expect(backendManifest.engines.bun).toBe(expected)
    })

    it('enforces the runtime in the backend entrypoint before creating the app', () => {
      const entrypoint = readFileSync(join(REPO_ROOT, 'backend', 'src', 'index.ts'), 'utf8')
      expect(entrypoint).toContain('enforceSupportedBunRuntime()')
      expect(entrypoint.indexOf('enforceSupportedBunRuntime()')).toBeLessThan(
        entrypoint.indexOf('createBackendApp()'),
      )
    })
  })
})
