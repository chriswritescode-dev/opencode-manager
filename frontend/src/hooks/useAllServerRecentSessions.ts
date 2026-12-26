import { useMemo } from 'react'
import { useQueries } from '@tanstack/react-query'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { SessionInfo } from '@opencode-manager/shared/opencode'
import type { Repo } from '@/api/types'
import {
  findRemoteProjectForDirectory,
  GLOBAL_OPENCODE_PROJECT_ID,
  remoteProjectName,
  type OpenCodeProject,
} from '@/api/opencode'
import { usePendingInputSessionIDs } from '@/contexts/repo-worktrees-context'
import { useOpenCodeServers, useOpenCodeServerStatuses } from '@/hooks/useOpenCodeServers'
import { remoteProjectsQueryOptions, useOpenCodeProjects } from '@/hooks/useRemoteProjects'
import { useSessionPins } from '@/hooks/useSessionPins'
import { useNavigableRepos } from '@/hooks/useSidebarRepoGroups'
import { useSessionStatus, type SessionStatusType } from '@/stores/sessionStatusStore'
import {
  attentionKey,
  isSessionUnread,
  useSessionAttentionStore,
  type SessionAttentionRecord,
} from '@/stores/sessionAttentionStore'
import { LOCAL_SERVER_LABEL } from '@/components/navigation/LinkedServersNav'
import { buildAllPinnedSessionKeys, buildScopedSessionKey } from '@/lib/sessionKey'
import { getDirectoryName, getRepoDisplayName } from '@/lib/utils'
import { getServerSessionPath, getSessionPath } from '@/lib/navigation'
import { collectActiveRoots } from '@/lib/activeWork'
import { activeWorkSessionsQueryOptions } from '@/hooks/useActiveWork'
import {
  buildRepoByDirectory,
  buildRepoByProjectId,
  resolveLocalSessionRepo,
} from '@/components/navigation/sidebar-session-tree'
import type { DrawerSessionEntry } from '@/components/navigation/useDrawerSessions'

export const CROSS_SERVER_RECENT_LIMIT = 8

const EMPTY_SESSIONS: readonly SessionInfo[] = []
const EMPTY_PROJECTS: readonly OpenCodeProject[] = []
const EMPTY_STRING_SET: ReadonlySet<string> = new Set()
const EMPTY_TOP_CANDIDATES: readonly TopRecentCandidate[] = []
const EMPTY_ENTRIES: CrossServerRecentEntry[] = []

export interface CrossServerRecentEntry extends DrawerSessionEntry {
  serverName: string
}

export interface UseAllServerRecentSessionsOptions {
  enabled?: boolean
  limit?: number
  includeIndicators?: boolean
  excludeKeys?: ReadonlySet<string>
}

export interface AllServerRecentSessionsResult {
  hasMultipleServers: boolean
  entries: CrossServerRecentEntry[]
  isLoading: boolean
}

interface RemoteProjectIndex {
  projects: readonly OpenCodeProject[]
  byId: ReadonlyMap<string, OpenCodeProject>
}

interface ActiveRecentServer {
  id: string
  name: string
  isLocal: boolean
}

interface ScannedRecentCandidate {
  activityAt: number
  order: number
  serverId: string
  serverName: string
  serverIsLocal: boolean
  session: SessionInfo
  repo: Repo | null
  attentionKey: string
  remoteProjectIndex: RemoteProjectIndex | undefined
}

interface TopRecentCandidate {
  key: string
  attentionKey: string
  session: SessionInfo
  repo: Repo | null
  projectName: string
  serverName: string
  serverId: string
  path: string
  activityAt: number
}

interface ActivitySelectorState {
  statuses: ReadonlyMap<string, SessionStatusType>
  parents: ReadonlyMap<string, string | null>
  runningShells: ReadonlyMap<string, { sessionID: string }>
}

interface AttentionSelectorState {
  records: Record<string, SessionAttentionRecord>
  baselines: Record<string, number>
}

interface HiddenSelectorState {
  records: Record<string, SessionAttentionRecord>
}

function combineSessionPages(
  results: ReadonlyArray<{ data?: SessionInfo[]; isLoading: boolean }>,
) {
  return {
    pages: results.map((result) => result.data ?? EMPTY_SESSIONS),
    isLoading: results.some((result) => result.isLoading),
  }
}

function combineProjectPages(
  results: ReadonlyArray<{ data?: OpenCodeProject[]; isLoading: boolean }>,
) {
  return {
    pages: results.map((result) => result.data ?? EMPTY_PROJECTS),
    isLoading: results.some((result) => result.isLoading),
  }
}

function buildRemoteProjectIndex(projects: readonly OpenCodeProject[]): RemoteProjectIndex {
  const byId = new Map<string, OpenCodeProject>()
  for (const project of projects) {
    if (!byId.has(project.id)) byId.set(project.id, project)
  }
  return { projects, byId }
}

function resolveRemoteProject(
  index: RemoteProjectIndex | undefined,
  session: Pick<SessionInfo, 'projectID' | 'location'>,
): OpenCodeProject | undefined {
  if (!index) return undefined
  if (session.projectID && session.projectID !== GLOBAL_OPENCODE_PROJECT_ID) {
    return index.byId.get(session.projectID)
  }
  return (
    (session.projectID ? index.byId.get(session.projectID) : undefined) ??
    findRemoteProjectForDirectory(index.projects, session.location.directory)
  )
}

function isBetterCandidate(a: ScannedRecentCandidate, b: ScannedRecentCandidate): boolean {
  return a.activityAt > b.activityAt || (a.activityAt === b.activityAt && a.order < b.order)
}

function siftUp(heap: ScannedRecentCandidate[], index: number): void {
  let current = index
  while (current > 0) {
    const parent = (current - 1) >> 1
    if (!isBetterCandidate(heap[parent], heap[current])) break
    const parentCandidate = heap[parent]
    heap[parent] = heap[current]
    heap[current] = parentCandidate
    current = parent
  }
}

function siftDown(heap: ScannedRecentCandidate[]): void {
  let current = 0
  while (true) {
    const left = current * 2 + 1
    if (left >= heap.length) break
    const right = left + 1
    let worst = left
    if (right < heap.length && isBetterCandidate(heap[left], heap[right])) {
      worst = right
    }
    if (!isBetterCandidate(heap[current], heap[worst])) break
    const currentCandidate = heap[current]
    heap[current] = heap[worst]
    heap[worst] = currentCandidate
    current = worst
  }
}

interface SelectTopRecentCandidatesInput {
  servers: ReadonlyArray<ActiveRecentServer>
  sessionPages: ReadonlyArray<readonly SessionInfo[]>
  remoteProjectIndexes: ReadonlyArray<RemoteProjectIndex>
  repoByDirectory: ReadonlyMap<string, Repo>
  repoByProjectId: ReadonlyMap<string, Repo>
  hiddenKeys: ReadonlySet<string>
  excludedKeys: ReadonlySet<string>
  limit: number
}

function selectTopRecentCandidates(input: SelectTopRecentCandidatesInput): TopRecentCandidate[] {
  const {
    servers,
    sessionPages,
    remoteProjectIndexes,
    repoByDirectory,
    repoByProjectId,
    hiddenKeys,
    excludedKeys,
    limit,
  } = input
  if (limit <= 0) return []
  const heap: ScannedRecentCandidate[] = []
  const remoteOffset = servers[0]?.isLocal ? 1 : 0
  let order = 0

  for (let serverIndex = 0; serverIndex < servers.length; serverIndex += 1) {
    const server = servers[serverIndex]
    const sessions = sessionPages[serverIndex] ?? EMPTY_SESSIONS
    const remoteProjectIndex = server.isLocal
      ? undefined
      : remoteProjectIndexes[serverIndex - remoteOffset]

    for (const session of sessions) {
      if (session.parentID) continue
      if (session.time.archived) continue
      const activityAt = session.time.idle ?? session.time.updated
      const worst = heap[0]
      if (heap.length >= limit && worst && activityAt <= worst.activityAt) continue
      const sessionAttentionKey = attentionKey(server.id, session.id)
      if (hiddenKeys.has(sessionAttentionKey) || excludedKeys.has(sessionAttentionKey)) continue
      let repo: Repo | null = null
      if (server.isLocal) {
        const matchedRepo = resolveLocalSessionRepo({
          session,
          repoByDirectory,
          repoByProjectId,
        })
        if (!matchedRepo) continue
        repo = matchedRepo
      }
      const candidate: ScannedRecentCandidate = {
        activityAt,
        order,
        serverId: server.id,
        serverName: server.name,
        serverIsLocal: server.isLocal,
        session,
        repo,
        attentionKey: sessionAttentionKey,
        remoteProjectIndex,
      }
      order += 1
      if (heap.length < limit) {
        heap.push(candidate)
        siftUp(heap, heap.length - 1)
      } else {
        heap[0] = candidate
        siftDown(heap)
      }
    }
  }

  heap.sort((a, b) => (b.activityAt - a.activityAt) || (a.order - b.order))

  const winners: TopRecentCandidate[] = []
  for (const candidate of heap) {
    const scopedKey = buildScopedSessionKey(
      candidate.serverId,
      candidate.session.location.directory,
      candidate.session.id,
    )
    if (candidate.serverIsLocal) {
      const repo = candidate.repo
      if (!repo) continue
      winners.push({
        key: scopedKey,
        attentionKey: candidate.attentionKey,
        session: candidate.session,
        repo,
        projectName: getRepoDisplayName(repo),
        serverName: candidate.serverName,
        serverId: candidate.serverId,
        path: getSessionPath(repo.id, candidate.session.id),
        activityAt: candidate.activityAt,
      })
      continue
    }
    const project = resolveRemoteProject(candidate.remoteProjectIndex, candidate.session)
    const projectName = project
      ? remoteProjectName(project)
      : getDirectoryName(candidate.session.location.directory) || candidate.serverName
    winners.push({
      key: scopedKey,
      attentionKey: candidate.attentionKey,
      session: candidate.session,
      repo: null,
      projectName,
      serverName: candidate.serverName,
      serverId: candidate.serverId,
      path: getServerSessionPath(candidate.serverId, candidate.session.id),
      activityAt: candidate.activityAt,
    })
  }
  return winners
}

export function useAllServerRecentSessions(
  options: UseAllServerRecentSessionsOptions = {},
): AllServerRecentSessionsResult {
  const requestedEnabled = options.enabled ?? true
  const limit = options.limit ?? CROSS_SERVER_RECENT_LIMIT
  const includeIndicators = options.includeIndicators ?? true
  const excludeKeys = options.excludeKeys ?? EMPTY_STRING_SET
  const { servers } = useOpenCodeServers()
  const { statusById } = useOpenCodeServerStatuses()

  const connectedRemoteServers = useMemo(
    () =>
      servers
        .filter((server) => server.enabled && statusById[server.id]?.connected === true)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [servers, statusById],
  )

  const hasConnectedRemoteServers = connectedRemoteServers.length > 0
  const isLocalConnected = statusById[LOCAL_OPENCODE_SERVER_ID]?.connected !== false
  const enabled = requestedEnabled && hasConnectedRemoteServers

  const { repos, isLoading: isReposLoading } = useNavigableRepos(enabled && isLocalConnected)
  const {
    projects: localProjects,
    showsInitialLoading: isLocalProjectsLoading,
  } = useOpenCodeProjects(LOCAL_OPENCODE_SERVER_ID, { enabled: enabled && isLocalConnected })
  const repoByDirectory = useMemo(() => buildRepoByDirectory(repos), [repos])
  const repoByProjectId = useMemo(
    () => buildRepoByProjectId(repos, localProjects),
    [repos, localProjects],
  )

  const activeServers = useMemo(
    () =>
      enabled
        ? [
            ...(isLocalConnected
              ? [{ id: LOCAL_OPENCODE_SERVER_ID, name: LOCAL_SERVER_LABEL, isLocal: true }]
              : []),
            ...connectedRemoteServers.map((server) => ({
              id: server.id,
              name: server.name,
              isLocal: false,
            })),
          ]
        : [],
    [connectedRemoteServers, enabled, isLocalConnected],
  )

  const sessionQueryState = useQueries({
    queries: activeServers.map((server) => activeWorkSessionsQueryOptions(server.id)),
    combine: combineSessionPages,
  })

  const remoteProjectQueryState = useQueries({
    queries: connectedRemoteServers.map((server) => ({
      ...remoteProjectsQueryOptions(server.id),
      enabled,
    })),
    combine: combineProjectPages,
  })

  const remoteProjectIndexes = useMemo(
    () => remoteProjectQueryState.pages.map(buildRemoteProjectIndex),
    [remoteProjectQueryState.pages],
  )

  const selectHiddenSignature = useMemo(() => {
    if (!enabled) return () => ''
    let lastRecords: Record<string, SessionAttentionRecord> | undefined
    let lastSignature = ''
    return (state: HiddenSelectorState): string => {
      if (state.records === lastRecords) return lastSignature
      lastRecords = state.records
      const hidden: string[] = []
      for (let serverIndex = 0; serverIndex < activeServers.length; serverIndex += 1) {
        const server = activeServers[serverIndex]
        const sessions = sessionQueryState.pages[serverIndex] ?? EMPTY_SESSIONS
        for (const session of sessions) {
          const key = attentionKey(server.id, session.id)
          if (state.records[key]?.hidden) hidden.push(key)
        }
      }
      lastSignature = hidden.join('\0')
      return lastSignature
    }
  }, [activeServers, enabled, sessionQueryState.pages])
  const hiddenSignature = useSessionAttentionStore(selectHiddenSignature)

  const topCandidates = useMemo(() => {
    if (!enabled || limit <= 0) return EMPTY_TOP_CANDIDATES
    const hiddenKeys = hiddenSignature
      ? new Set(hiddenSignature.split('\0'))
      : EMPTY_STRING_SET
    return selectTopRecentCandidates({
      servers: activeServers,
      sessionPages: sessionQueryState.pages,
      remoteProjectIndexes,
      repoByDirectory,
      repoByProjectId,
      hiddenKeys,
      excludedKeys: excludeKeys,
      limit,
    })
  }, [
    activeServers,
    enabled,
    excludeKeys,
    hiddenSignature,
    limit,
    remoteProjectIndexes,
    repoByDirectory,
    repoByProjectId,
    sessionQueryState.pages,
  ])

  const pendingInputSessionIDs = usePendingInputSessionIDs()

  const selectActivityMask = useMemo(() => {
    if (!enabled || !includeIndicators || topCandidates.length === 0) return () => ''
    return (state: ActivitySelectorState): string => {
      const roots = collectActiveRoots({
        statuses: state.statuses,
        parents: state.parents,
        runningShells: state.runningShells,
        pendingInputSessionIDs,
      })
      let mask = ''
      for (const candidate of topCandidates) {
        const needsInput = roots.needsInput.has(candidate.session.id)
        const running = roots.running.has(candidate.session.id)
        const code = (needsInput ? 2 : 0) + (running ? 1 : 0)
        mask += String(code)
      }
      return mask
    }
  }, [enabled, includeIndicators, pendingInputSessionIDs, topCandidates])
  const activityMask = useSessionStatus(selectActivityMask)

  const selectUnreadMask = useMemo(() => {
    if (!enabled || !includeIndicators || topCandidates.length === 0) return () => ''
    let lastRecords: Record<string, SessionAttentionRecord> | undefined
    let lastBaselines: Record<string, number> | undefined
    let lastMask = ''
    return (state: AttentionSelectorState): string => {
      if (state.records === lastRecords && state.baselines === lastBaselines) return lastMask
      lastRecords = state.records
      lastBaselines = state.baselines
      let mask = ''
      for (const candidate of topCandidates) {
        const unread = isSessionUnread({
          record: state.records[candidate.attentionKey],
          baseline: state.baselines[candidate.serverId],
          activityAt: candidate.activityAt,
        })
        mask += unread ? '1' : '0'
      }
      lastMask = mask
      return mask
    }
  }, [enabled, includeIndicators, topCandidates])
  const unreadMask = useSessionAttentionStore(selectUnreadMask)

  const { data: pins } = useSessionPins()
  const pinnedServerKeys = useMemo(
    () => (enabled && includeIndicators ? buildAllPinnedSessionKeys(pins ?? []) : EMPTY_STRING_SET),
    [enabled, includeIndicators, pins],
  )

  const pinMask = useMemo(() => {
    if (!enabled || !includeIndicators || topCandidates.length === 0) return ''
    let mask = ''
    for (const candidate of topCandidates) {
      mask += pinnedServerKeys.has(candidate.key) ? '1' : '0'
    }
    return mask
  }, [enabled, includeIndicators, pinnedServerKeys, topCandidates])

  const entries = useMemo(() => {
    if (topCandidates.length === 0) return EMPTY_ENTRIES
    return topCandidates.map((candidate, index) => {
      const activityCode = activityMask[index]
      return {
        key: candidate.key,
        session: candidate.session,
        repo: candidate.repo,
        projectName: candidate.projectName,
        serverName: candidate.serverName,
        serverId: candidate.serverId,
        path: candidate.path,
        isPinned: pinMask[index] === '1',
        needsInput: activityCode === '2' || activityCode === '3',
        running: activityCode === '1' || activityCode === '3',
        unread: unreadMask[index] === '1',
        activityAt: candidate.activityAt,
      }
    })
  }, [activityMask, pinMask, topCandidates, unreadMask])

  const isLoading =
    enabled &&
    (isReposLoading ||
      (isLocalConnected && isLocalProjectsLoading) ||
      sessionQueryState.isLoading ||
      remoteProjectQueryState.isLoading)

  return {
    hasMultipleServers: hasConnectedRemoteServers,
    entries,
    isLoading,
  }
}
