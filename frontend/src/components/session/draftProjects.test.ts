import { describe, expect, it } from 'vitest'
import { makeSession } from '@/test/fixtures/api'
import { DRAFT_PROJECT_LIMIT, rankRecentProjects, resolveDraftProject, type DraftProject, type ResolvedDraftProject } from './draftProjects'

const projectsByDirectory = new Map<string, ResolvedDraftProject>([
  ['/work/alpha', { key: '1', name: 'Alpha', directory: '/work/alpha' }],
  ['/work/beta', { key: '2', name: 'Beta', directory: '/work/beta' }],
  ['/work/gamma', { key: '3', name: 'Gamma', directory: '/work/gamma' }],
])

const resolveProject = (session: ReturnType<typeof makeSession>) =>
  projectsByDirectory.get(session.location.directory)

const session = (id: string, directory: string, updated: number, overrides = {}) =>
  makeSession({ id, location: { directory }, time: { created: 1, updated }, ...overrides })

describe('rankRecentProjects', () => {
  it('returns an empty list without sessions', () => {
    expect(rankRecentProjects([], resolveProject)).toEqual([])
  })

  it('keeps the latest session per project', () => {
    const ranked = rankRecentProjects(
      [
        session('a1', '/work/alpha', 100),
        session('a2', '/work/alpha', 300),
        session('b1', '/work/beta', 200),
      ],
      resolveProject,
    )

    expect(ranked).toEqual([
      { key: '1', name: 'Alpha', directory: '/work/alpha', updatedAt: 300 },
      { key: '2', name: 'Beta', directory: '/work/beta', updatedAt: 200 },
    ])
  })

  it('orders projects by latest activity and breaks ties by name', () => {
    const ranked = rankRecentProjects(
      [
        session('g1', '/work/gamma', 300),
        session('b1', '/work/beta', 300),
        session('a1', '/work/alpha', 100),
      ],
      resolveProject,
    )

    expect(ranked.map((project) => project.name)).toEqual(['Beta', 'Gamma', 'Alpha'])
  })

  it('applies the limit and defaults to the draft project limit', () => {
    const many = Array.from({ length: DRAFT_PROJECT_LIMIT + 2 }, (_, index) => {
      const directory = `/work/project-${index}`
      projectsByDirectory.set(directory, { key: directory, name: directory, directory })
      return session(directory, directory, 100 + index)
    })

    expect(rankRecentProjects(many, resolveProject)).toHaveLength(DRAFT_PROJECT_LIMIT)
    expect(rankRecentProjects(many, resolveProject, 2)).toHaveLength(2)
  })

  it('ignores unresolvable, child and archived sessions', () => {
    const ranked = rankRecentProjects(
      [
        session('unknown', '/work/unknown', 400),
        session('child', '/work/alpha', 500, { parentID: 'parent' }),
        session('archived', '/work/beta', 600, { time: { created: 1, updated: 600, archived: 600 } }),
        session('live', '/work/gamma', 200),
      ],
      resolveProject,
    )

    expect(ranked.map((project) => project.name)).toEqual(['Gamma'])
  })
})

describe('resolveDraftProject', () => {
  const alpha: DraftProject = { key: '1', name: 'Alpha', directory: '/work/alpha', updatedAt: 300 }
  const beta: DraftProject = { key: '2', name: 'Beta', directory: '/work/beta', updatedAt: 200 }
  const recent: DraftProject[] = [alpha, beta]

  it('keeps an explicitly selected project', () => {
    expect(resolveDraftProject(recent, beta, alpha)).toBe(alpha)
  })

  it('preselects the stored default project when present', () => {
    expect(resolveDraftProject(recent, beta, null)).toBe(beta)
  })

  it('falls back to the most recent project when no default is available', () => {
    expect(resolveDraftProject(recent, null, null)).toBe(alpha)
  })

  it('returns null without projects', () => {
    expect(resolveDraftProject([], null, null)).toBeNull()
  })
})
