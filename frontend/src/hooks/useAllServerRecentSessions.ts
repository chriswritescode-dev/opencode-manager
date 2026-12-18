import { useMemo } from 'react'
import { useQueries } from '@tanstack/react-query'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { SessionInfo } from '@opencode-manager/shared/opencode'
import type { Repo } from '@/api/types'
import {
  findRemoteProjectForSession,
  listSessionPage,
  remoteProjectName,
} from '@/api/opencode'
import { usePendingInputSessionIDs } from '@/contexts/repo-worktrees-context'
import { useOpenCodeServers, useOpenCodeServerStatuses } from '@/hooks/useOpenCodeServers'
import { remoteProjectsQueryOptions, useOpenCodeProjects } from '@/hooks/useRemoteProjects'
import { useSessionPins } from '@/hooks/useSessionPins'
import { useNavigableRepos } from '@/hooks/useSidebarRepoGroups'
import { useSessionStatus } from '@/stores/sessionStatusStore'
import {
  attentionKey,
  isSessionUnread,
  useSessionAttentionStore,
} from '@/stores/sessionAttentionStore'
import { LOCAL_SERVER_LABEL } from '@/components/navigation/LinkedServersNav'
import { buildAllPinnedSessionKeys, buildScopedSessionKey } from '@/lib/sessionKey'
import { getDirectoryName, getRepoDisplayName } from '@/lib/utils'
import { getServerSessionPath, getSessionPath } from '@/lib/navigation'
import { activeWorkSessionsQueryKey } from '@/lib/queryInvalidation'
import { collectActiveRoots } from '@/lib/activeWork'
import {
  buildRepoByDirectory,
  buildRepoByProjectId,
  resolveLocalSessionRepo,
} from '@/components/navigation/sidebar-session-tree'
import type { DrawerSessionEntry } from '@/components/navigation/useDrawerSessions'

export const CROSS_SERVER_RECENT_LIMIT = 8

export interface CrossServerRecentEntry extends DrawerSessionEntry {
  serverName: string
}

export interface UseAllServerRecentSessionsOptions {
  enabled?: boolean
  limit?: number
}

export interface AllServerRecentSessionsResult {
  hasMultipleServers: boolean
  entries: CrossServerRecentEntry[]
  isLoading: boolean
}

export function useAllServerRecentSessions(
  options: UseAllServerRecentSessionsOptions = {},
): AllServerRecentSessionsResult {
  const requestedEnabled = options.enabled ?? true
  const limit = options.limit ?? CROSS_SERVER_RECENT_LIMIT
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

  const sessionQueries = useQueries({
    queries: activeServers.map((server) => ({
      queryKey: activeWorkSessionsQueryKey(server.id),
      queryFn: async (): Promise<SessionInfo[]> =>
        (await listSessionPage({ limit: 50, order: 'desc' }, server.id)).items,
      staleTime: 10000,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      retry: 1,
    })),
  })

  const remoteProjectQueries = useQueries({
    queries: connectedRemoteServers.map((server) => ({
      ...remoteProjectsQueryOptions(server.id),
      enabled,
    })),
  })

  const { data: pins } = useSessionPins()
  const pinnedServerKeys = useMemo(
    () => buildAllPinnedSessionKeys(pins ?? []),
    [pins],
  )

  const statuses = useSessionStatus((state) => state.statuses)
  const parents = useSessionStatus((state) => state.parents)
  const runningShells = useSessionStatus((state) => state.runningShells)
  const pendingInputSessionIDs = usePendingInputSessionIDs()
  const roots = useMemo(
    () => collectActiveRoots({ statuses, parents, runningShells, pendingInputSessionIDs }),
    [statuses, parents, runningShells, pendingInputSessionIDs],
  )

  const records = useSessionAttentionStore((state) => state.records)
  const baselines = useSessionAttentionStore((state) => state.baselines)

  const entries = useMemo(() => {
    if (!enabled) return []
    const localCount = isLocalConnected ? 1 : 0
    const result: CrossServerRecentEntry[] = []

    activeServers.forEach((server, index) => {
      const sessions = sessionQueries[index]?.data ?? []
      const projects = server.isLocal
        ? []
        : (remoteProjectQueries[index - localCount]?.data ?? [])

      for (const session of sessions) {
        if (session.parentID) continue
        if (session.time.archived) continue
        const record = records[attentionKey(server.id, session.id)]
        if (record?.hidden) continue

        let repo: Repo | null = null
        let projectName: string
        let path: string

        if (server.isLocal) {
          const matchedRepo = resolveLocalSessionRepo({
            session,
            repoByDirectory,
            repoByProjectId,
            worktreeByDirectory: new Map(),
          })
          if (!matchedRepo) continue
          repo = matchedRepo
          projectName = getRepoDisplayName(matchedRepo)
          path = getSessionPath(matchedRepo.id, session.id)
        } else {
          const project = findRemoteProjectForSession(projects, session)
          projectName = project
            ? remoteProjectName(project)
            : getDirectoryName(session.location.directory) || server.name
          path = getServerSessionPath(server.id, session.id)
        }

        const activityAt = session.time.idle ?? session.time.updated
        const scopedKey = buildScopedSessionKey(server.id, session.location.directory, session.id)
        result.push({
          key: scopedKey,
          session,
          repo,
          projectName,
          serverName: server.name,
          serverId: server.id,
          path,
          isPinned: pinnedServerKeys.has(scopedKey),
          needsInput: roots.needsInput.has(session.id),
          running: roots.running.has(session.id),
          unread: isSessionUnread({
            record,
            baseline: baselines[server.id],
            activityAt,
          }),
          activityAt,
        })
      }
    })

    result.sort((a, b) => b.activityAt - a.activityAt)
    return result.slice(0, limit)
  }, [
    activeServers,
    baselines,
    enabled,
    isLocalConnected,
    limit,
    pinnedServerKeys,
    records,
    remoteProjectQueries,
    repoByDirectory,
    repoByProjectId,
    roots,
    sessionQueries,
  ])

  const isLoading =
    enabled &&
    (isReposLoading ||
      (isLocalConnected && isLocalProjectsLoading) ||
      sessionQueries.some((query) => query.isLoading) ||
      remoteProjectQueries.some((query) => query.isLoading))

  return {
    hasMultipleServers: hasConnectedRemoteServers,
    entries,
    isLoading,
  }
}
