import { useCallback, useEffect, useMemo } from 'react'
import { useQueries } from '@tanstack/react-query'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { Repo, Session } from '@/api/types'
import { findRemoteProjectForDirectory, remoteProjectName } from '@/api/opencode'
import { useActiveWork, useActivityWindowMinutes } from '@/hooks/useActiveWork'
import { sessionQueryOptions } from '@/hooks/useOpenCode'
import { useRemoteProjects } from '@/hooks/useRemoteProjects'
import { useSessionPins } from '@/hooks/useSessionPins'
import { useSessionSearch } from '@/hooks/useSessionSearch'
import { useNavigableRepos } from '@/hooks/useSidebarRepoGroups'
import { useSidebarServerSelection } from '@/hooks/useSidebarServerSelection'
import {
  attentionKey,
  isSessionUnread,
  useSessionAttentionStore,
} from '@/stores/sessionAttentionStore'
import { buildPinnedSessionKeys, buildSessionKey, getSessionKey } from '@/lib/sessionKey'
import { getRepoDisplayName } from '@/lib/utils'
import { getServerSessionPath, getSessionPath } from '@/lib/navigation'
import {
  buildRepoByDirectory,
  combineQuerySessions,
  mergeExtraSessions,
} from '@/components/navigation/sidebar-session-tree'
import { MS_PER_MINUTE } from '@/lib/activeWork'

export interface DrawerSessionEntry {
  key: string
  session: Session
  repo: Repo | null
  projectName: string
  serverId: string
  path: string
  isPinned: boolean
  needsInput: boolean
  running: boolean
  unread: boolean
  activityAt: number
}

export interface DrawerSessionsResult {
  serverId: string
  isLocal: boolean
  rows: DrawerSessionEntry[]
  pinned: DrawerSessionEntry[]
  recents: DrawerSessionEntry[]
  isLoading: boolean
  isPlaceholderData: boolean
  isError: boolean
  canFetchNextPage: boolean
  isFetchingNextPage: boolean
  isFetchNextPageError: boolean
  fetchNextPage: () => void
}

export interface UseDrawerSessionsOptions {
  debounceMs?: number
}

interface ActiveWorkFlags {
  needsInput: boolean
  running: boolean
}

export function useDrawerSessions(
  search = '',
  options: UseDrawerSessionsOptions = {},
): DrawerSessionsResult {
  const [serverId] = useSidebarServerSelection()
  const isLocal = serverId === LOCAL_OPENCODE_SERVER_ID
  const { repos } = useNavigableRepos(isLocal)
  const repoByDirectory = useMemo(() => buildRepoByDirectory(repos), [repos])
  const repoPaths = useMemo(() => repos.map((repo) => repo.fullPath), [repos])
  const { data: pins } = useSessionPins()
  const { projects } = useRemoteProjects(serverId, { enabled: !isLocal })
  const directories = useMemo(() => (isLocal ? repoPaths : []), [isLocal, repoPaths])
  const {
    query,
    setQuery,
    filteredSessions,
    isLoading,
    isPlaceholderData,
    isError,
    canFetchNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  } = useSessionSearch(directories, {
    allDirectories: true,
    serverId,
    initialQuery: search,
    debounceMs: options.debounceMs,
  })

  useEffect(() => {
    if (query !== search) setQuery(search)
  }, [query, search, setQuery])

  const trimmedSearch = search.trim()
  const pinnedKeys = useMemo(() => buildPinnedSessionKeys(pins ?? []), [pins])
  const loadedKeys = useMemo(
    () => new Set(filteredSessions.map((session) => getSessionKey(session))),
    [filteredSessions],
  )
  const missingPins = useMemo(() => {
    if (!isLocal || trimmedSearch) return []
    return (pins ?? []).filter(
      (pin) => !loadedKeys.has(buildSessionKey(pin.directory, pin.sessionId)),
    )
  }, [isLocal, trimmedSearch, pins, loadedKeys])

  const pinnedSessions = useQueries({
    queries: missingPins.map((pin) => sessionQueryOptions(pin.sessionId, pin.directory)),
    combine: combineQuerySessions,
  })

  const sessions = useMemo(
    () => mergeExtraSessions(filteredSessions, pinnedSessions),
    [filteredSessions, pinnedSessions],
  )

  const windowMinutes = useActivityWindowMinutes()
  const { groups } = useActiveWork(windowMinutes * MS_PER_MINUTE)
  const activeFlags = useMemo(() => {
    const flags = new Map<string, ActiveWorkFlags>()
    for (const item of groups.needsInput) {
      const key = attentionKey(item.serverId ?? LOCAL_OPENCODE_SERVER_ID, item.session.id)
      const current = flags.get(key)
      flags.set(key, { needsInput: true, running: current?.running ?? false })
    }
    for (const item of groups.running) {
      const key = attentionKey(item.serverId ?? LOCAL_OPENCODE_SERVER_ID, item.session.id)
      const current = flags.get(key)
      flags.set(key, { needsInput: current?.needsInput ?? false, running: true })
    }
    return flags
  }, [groups])

  const records = useSessionAttentionStore((state) => state.records)
  const baselines = useSessionAttentionStore((state) => state.baselines)
  const ensureBaseline = useSessionAttentionStore((state) => state.ensureBaseline)
  const publishLive = useSessionAttentionStore((state) => state.publishLive)

  useEffect(() => {
    if (isLoading) return
    ensureBaseline(serverId, Date.now())
  }, [ensureBaseline, isLoading, serverId])

  const rows = useMemo(() => {
    const entries: DrawerSessionEntry[] = []
    for (const session of sessions) {
      if (session.parentID) continue
      if (session.time.archived) continue
      const directory = session.location.directory
      const record = records[attentionKey(serverId, session.id)]
      if (record?.hidden && !trimmedSearch) continue

      let repo: Repo | null = null
      let projectName: string
      if (isLocal) {
        const matchedRepo = repoByDirectory.get(directory)
        if (!matchedRepo) continue
        repo = matchedRepo
        projectName = getRepoDisplayName(matchedRepo)
      } else {
        const project = findRemoteProjectForDirectory(projects, directory)
        if (!project) continue
        projectName = remoteProjectName(project)
      }

      const activityAt = session.time.idle ?? session.time.updated
      const flags = activeFlags.get(attentionKey(serverId, session.id))
      entries.push({
        key: getSessionKey(session),
        session,
        repo,
        projectName,
        serverId,
        path: repo ? getSessionPath(repo.id, session.id) : getServerSessionPath(serverId, session.id),
        isPinned: isLocal && pinnedKeys.has(buildSessionKey(directory, session.id)),
        needsInput: flags?.needsInput ?? false,
        running: flags?.running ?? false,
        unread: isSessionUnread({ record, baseline: baselines[serverId], activityAt }),
        activityAt,
      })
    }
    entries.sort((a, b) => b.activityAt - a.activityAt)
    return entries
  }, [
    activeFlags,
    baselines,
    isLocal,
    pinnedKeys,
    projects,
    records,
    repoByDirectory,
    serverId,
    sessions,
    trimmedSearch,
  ])

  const pinned = useMemo(() => rows.filter((entry) => entry.isPinned), [rows])
  const recents = useMemo(() => rows.filter((entry) => !entry.isPinned), [rows])
  const loadMore = useCallback(() => {
    void fetchNextPage()
  }, [fetchNextPage])

  useEffect(() => {
    const visibleRows = rows.filter(
      (entry) => !records[attentionKey(serverId, entry.session.id)]?.hidden,
    )
    publishLive({
      serverId,
      unreadCount: visibleRows.filter((entry) => entry.unread).length,
      needsInputCount: visibleRows.filter((entry) => entry.needsInput).length,
      sessions: Object.fromEntries(
        visibleRows.map((entry) => [
          entry.session.id,
          {
            title: entry.session.title ?? 'Untitled Session',
            path: entry.path,
            activityAt: entry.activityAt,
            projectName: entry.projectName,
            directory: entry.session.location.directory,
          },
        ]),
      ),
    })
  }, [publishLive, records, rows, serverId])

  return {
    serverId,
    isLocal,
    rows,
    pinned,
    recents,
    isLoading,
    isPlaceholderData,
    isError,
    canFetchNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage: loadMore,
  }
}
