import { describe, expect, it } from 'vitest'
import {
  DEFAULT_NEW_SESSION_MODE,
  NEW_SESSION_DEFAULT_MODE_KEY,
  NEW_SESSION_DEFAULT_PROJECT_KEY,
  readDefaultProject,
  readNewSessionDefault,
  readPreferredDirectory,
  writeDefaultProject,
  writeNewSessionDefault,
} from './newSessionDefault'

describe('new session default preference', () => {
  it('falls back to the recent project when nothing is stored', () => {
    expect(readNewSessionDefault()).toBe(DEFAULT_NEW_SESSION_MODE)
    expect(DEFAULT_NEW_SESSION_MODE).toBe('recent-project')
  })

  it.each(['recent-project', 'default-directory'] as const)('round-trips the %s mode', (mode) => {
    writeNewSessionDefault(mode)
    expect(readNewSessionDefault()).toBe(mode)
  })

  it.each([
    ['invalid json', 'not-json'],
    ['unknown mode', JSON.stringify('somewhere-else')],
    ['wrong shape', JSON.stringify({ mode: 'default-directory' })],
  ])('falls back for %s', (_label, raw) => {
    window.localStorage.setItem(NEW_SESSION_DEFAULT_MODE_KEY, raw)
    expect(readNewSessionDefault()).toBe(DEFAULT_NEW_SESSION_MODE)
  })
})

describe('new session default project', () => {
  it('returns null without a stored project', () => {
    expect(readDefaultProject('srv_local')).toBeNull()
  })

  it('round-trips a project per server', () => {
    writeDefaultProject('srv_local', '/work/alpha')
    writeDefaultProject('srv_remote', '/remote/beta')

    expect(readDefaultProject('srv_local')).toBe('/work/alpha')
    expect(readDefaultProject('srv_remote')).toBe('/remote/beta')
    expect(readDefaultProject('srv_unknown')).toBeNull()
  })

  it('replaces only the targeted server entry', () => {
    writeDefaultProject('srv_local', '/work/alpha')
    writeDefaultProject('srv_remote', '/remote/beta')
    writeDefaultProject('srv_local', '/work/gamma')

    expect(readDefaultProject('srv_local')).toBe('/work/gamma')
    expect(readDefaultProject('srv_remote')).toBe('/remote/beta')
  })

  it.each([
    ['invalid json', 'not-json'],
    ['wrong shape', JSON.stringify(['/work/alpha'])],
  ])('falls back for %s', (_label, raw) => {
    window.localStorage.setItem(NEW_SESSION_DEFAULT_PROJECT_KEY, raw)
    expect(readDefaultProject('srv_local')).toBeNull()
  })
})

describe('readPreferredDirectory', () => {
  it('ignores the stored project while the mode is most recent', () => {
    writeNewSessionDefault('recent-project')
    writeDefaultProject('srv_local', '/work/alpha')

    expect(readPreferredDirectory('srv_local')).toBeNull()
  })

  it('returns the stored project in default-directory mode', () => {
    writeNewSessionDefault('default-directory')
    writeDefaultProject('srv_local', '/work/alpha')

    expect(readPreferredDirectory('srv_local')).toBe('/work/alpha')
    expect(readPreferredDirectory('srv_remote')).toBeNull()
  })
})
