import type { SessionInfo } from '@opencode-manager/shared/opencode'

export const DRAFT_PROJECT_LIMIT = 5

export interface DraftProject {
  key: string
  name: string
  directory: string
  updatedAt: number
}

export interface ResolvedDraftProject {
  key: string
  name: string
  directory: string
}

export function resolveDraftProject(
  recentProjects: readonly DraftProject[],
  preferred: DraftProject | null,
  selected: DraftProject | null,
): DraftProject | null {
  return selected ?? preferred ?? recentProjects[0] ?? null
}

export function rankRecentProjects(
  sessions: readonly SessionInfo[],
  resolveProject: (session: SessionInfo) => ResolvedDraftProject | null | undefined,
  limit = DRAFT_PROJECT_LIMIT,
): DraftProject[] {
  const latest = new Map<string, DraftProject>()
  for (const session of sessions) {
    if (session.parentID || session.time.archived) continue
    const project = resolveProject(session)
    if (!project) continue
    const updatedAt = session.time.updated
    const current = latest.get(project.key)
    if (current && current.updatedAt >= updatedAt) continue
    latest.set(project.key, { ...project, updatedAt })
  }
  return [...latest.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name))
    .slice(0, Math.max(limit, 0))
}
