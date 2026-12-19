import { useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useQueries } from '@tanstack/react-query'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import {
  findRemoteProjectForSession,
  remoteProjectName,
  type OpenCodeProject,
} from '@/api/opencode'
import type { Session } from '@/api/types'
import { ActivityStateIndicator } from '@/components/activity/ActivityStateIndicator'
import { sessionQueryOptions, useSessionsAcrossDirectories } from '@/hooks/useOpenCode'
import { useActiveRemoteDirectory } from '@/hooks/useActiveRemoteDirectory'
import { useRemoteProjectsByActivity } from '@/hooks/useRemoteProjects'
import { useOpenCodeServers, useOpenCodeServerStatuses } from '@/hooks/useOpenCodeServers'
import { useProjectActivityState } from '@/hooks/useActiveWork'
import { useSessionPins } from '@/hooks/useSessionPins'
import { useSessionSearch } from '@/hooks/useSessionSearch'
import {
  getServerProjectPath,
  getServerSessionPath,
} from '@/lib/navigation'
import { buildPinnedSessionKeys, buildSessionKey, getSessionKey } from '@/lib/sessionKey'
import { partitionSessions } from '@/components/session/session-partition'
import {
  NewSessionButton,
  RepoNavGroup,
  SessionNavLink,
  SessionNavRow,
  SessionNavStatus,
} from '@/components/navigation/RepoSessionNav'
import {
  SIDEBAR_SESSIONS_PER_REPO,
  combineQuerySessions,
  isCurrentSessionItem,
  mergeExtraSessions,
  normalizeDirectory,
  type SidebarSessionItem,
} from '@/components/navigation/sidebar-session-tree'

const REMOTE_SEARCH_LIMIT = 50

function buildRemoteItem(
  session: Session,
  serverId: string,
  projectLabel: string,
  isPinned: boolean,
): SidebarSessionItem {
  return {
    key: getSessionKey(session),
    session,
    repoId: 0,
    serverId,
    repoLabel: projectLabel,
    branchLabel: null,
    isWorktree: false,
    isPinned,
    path: getServerSessionPath(serverId, session.id),
  }
}

function RemoteProjectActivityIndicator({ serverId, project }: { serverId: string; project: OpenCodeProject }) {
  const state = useProjectActivityState(serverId, project)

  return <ActivityStateIndicator state={state} />
}

interface RemoteSessionRowsProps {
  serverId: string
  projectLabel: string
  sessions: Session[]
  pinnedKeys: ReadonlySet<string>
  isLoading: boolean
  isError: boolean
  hasMore?: boolean
  allSessionsPath?: string
  onSelectSession: (path: string) => void
}

function RemoteSessionRows({
  serverId,
  projectLabel,
  sessions,
  pinnedKeys,
  isLoading,
  isError,
  hasMore,
  allSessionsPath,
  onSelectSession,
}: RemoteSessionRowsProps) {
  const location = useLocation()
  const visibleSessions = useMemo(
    () => sessions.filter((session) => !session.time.archived),
    [sessions],
  )
  const sortedSessions = useMemo(() => {
    const { pinned, today, older } = partitionSessions(visibleSessions, pinnedKeys, getSessionKey)
    return [...pinned, ...today, ...older]
  }, [visibleSessions, pinnedKeys])

  if (isLoading) return <SessionNavStatus>Loading sessions...</SessionNavStatus>
  if (isError) return <SessionNavStatus>Failed to load sessions</SessionNavStatus>
  if (visibleSessions.length === 0) return <SessionNavStatus>No sessions</SessionNavStatus>

  return (
    <>
      {sortedSessions.map((session) => {
        const item = buildRemoteItem(
          session,
          serverId,
          projectLabel,
          pinnedKeys.has(getSessionKey(session)),
        )
        return (
          <SessionNavRow
            key={item.key}
            item={item}
            isCurrent={isCurrentSessionItem(item, location.pathname)}
            onSelect={onSelectSession}
          />
        )
      })}
      {hasMore && allSessionsPath && (
        <SessionNavLink onClick={() => onSelectSession(allSessionsPath)}>All sessions</SessionNavLink>
      )}
    </>
  )
}

interface RemoteProjectSessionsProps {
  serverId: string
  project: OpenCodeProject
  onSelectSession: (path: string) => void
}

function RemoteProjectSessions({ serverId, project, onSelectSession }: RemoteProjectSessionsProps) {
  const { data, isLoading, isError, hasNextPage } = useSessionsAcrossDirectories([project.canonical], {
    serverId,
    project: { id: project.id },
    limit: SIDEBAR_SESSIONS_PER_REPO,
  })
  const { data: pins } = useSessionPins()
  const pinnedKeys = useMemo(
    () => buildPinnedSessionKeys(pins ?? [], serverId),
    [pins, serverId],
  )
  const loadedKeys = useMemo(
    () => new Set(data.map((session) => buildSessionKey(session.location.directory, session.id))),
    [data],
  )
  const projectDirectories = useMemo(() => {
    const directories = new Set<string>()
    for (const rawDirectory of [project.canonical, ...(project.sandboxes ?? [])]) {
      const normalized = normalizeDirectory(rawDirectory)
      if (normalized) directories.add(normalized)
    }
    return [...directories]
  }, [project.canonical, project.sandboxes])
  const missingPins = useMemo(
    () =>
      (pins ?? []).filter((pin) => {
        if ((pin.serverId ?? LOCAL_OPENCODE_SERVER_ID) !== serverId) return false
        const directory = normalizeDirectory(pin.directory)
        if (!directory) return false
        const matchesProject = projectDirectories.some(
          (projectDir) => directory === projectDir || directory.startsWith(`${projectDir}/`),
        )
        if (!matchesProject) return false
        return !loadedKeys.has(buildSessionKey(pin.directory, pin.sessionId))
      }),
    [pins, serverId, projectDirectories, loadedKeys],
  )
  const pinnedSessions = useQueries({
    queries: missingPins.map((pin) =>
      sessionQueryOptions(pin.sessionId, pin.directory, serverId),
    ),
    combine: combineQuerySessions,
  })
  const sessions = useMemo(
    () => mergeExtraSessions(data, pinnedSessions),
    [data, pinnedSessions],
  )

  return (
    <RemoteSessionRows
      serverId={serverId}
      projectLabel={remoteProjectName(project)}
      sessions={sessions}
      pinnedKeys={pinnedKeys}
      isLoading={isLoading}
      isError={isError}
      hasMore={Boolean(hasNextPage)}
      allSessionsPath={getServerProjectPath(serverId, project.canonical)}
      onSelectSession={onSelectSession}
    />
  )
}

interface RemoteProjectGroupProps {
  serverId: string
  project: OpenCodeProject
  isOpen: boolean
  isCurrent: boolean
  onToggle?: () => void
  onOpenProject: (path: string) => void
  onSelectSession: (path: string) => void
  children: React.ReactNode
}

function RemoteProjectGroup({
  serverId,
  project,
  isOpen,
  isCurrent,
  onToggle,
  onOpenProject,
  onSelectSession,
  children,
}: RemoteProjectGroupProps) {
  const name = remoteProjectName(project)

  return (
    <RepoNavGroup
      name={name}
      branch={project.canonical}
      isOpen={isOpen}
      isCurrent={isCurrent}
      onOpenRepo={() => onOpenProject(getServerProjectPath(serverId, project.canonical))}
      onToggle={onToggle}
      indicator={<RemoteProjectActivityIndicator serverId={serverId} project={project} />}
      actions={
        <NewSessionButton
          directory={project.canonical}
          label={name}
          serverId={serverId}
          sessionPath={(sessionId) => getServerSessionPath(serverId, sessionId)}
          onOpenSession={onSelectSession}
        />
      }
    >
      {children}
    </RepoNavGroup>
  )
}

function isProjectActive(
  project: OpenCodeProject,
  activeProjectId: string | null,
  normalizedActiveDirectory: string | null,
): boolean {
  if (activeProjectId !== null) return project.id === activeProjectId
  return normalizeDirectory(project.canonical) === normalizedActiveDirectory
}

interface RemoteProjectGroupsProps {
  serverId: string
  projects: OpenCodeProject[]
  activeProjectId: string | null
  activeDirectory: string | null
  isVisible: boolean
  onOpenProject: (path: string) => void
  onSelectSession: (path: string) => void
}

function RemoteProjectGroups({
  serverId,
  projects,
  activeProjectId,
  activeDirectory,
  isVisible,
  onOpenProject,
  onSelectSession,
}: RemoteProjectGroupsProps) {
  const [expandedProjectId, setExpandedProjectId] = useState<string | null>(null)
  const normalizedActiveDirectory = normalizeDirectory(activeDirectory)

  useEffect(() => {
    if (!isVisible) return
    if (activeProjectId === null && !normalizedActiveDirectory) return
    const match = projects.find((project) =>
      isProjectActive(project, activeProjectId, normalizedActiveDirectory),
    )
    if (match) setExpandedProjectId(match.id)
  }, [isVisible, activeProjectId, normalizedActiveDirectory, projects])

  return (
    <>
      {projects.map((project) => {
        const isExpanded = expandedProjectId === project.id
        return (
          <RemoteProjectGroup
            key={project.id}
            serverId={serverId}
            project={project}
            isOpen={isExpanded}
            isCurrent={isProjectActive(project, activeProjectId, normalizedActiveDirectory)}
            onToggle={() =>
              setExpandedProjectId((current) => (current === project.id ? null : project.id))
            }
            onOpenProject={onOpenProject}
            onSelectSession={onSelectSession}
          >
            <RemoteProjectSessions
              serverId={serverId}
              project={project}
              onSelectSession={onSelectSession}
            />
          </RemoteProjectGroup>
        )
      })}
    </>
  )
}

interface RemoteProjectSearchResultsProps {
  serverId: string
  projects: OpenCodeProject[]
  activeProjectId: string | null
  activeDirectory: string | null
  search: string
  onOpenProject: (path: string) => void
  onSelectSession: (path: string) => void
}

function RemoteProjectSearchResults({
  serverId,
  projects,
  activeProjectId,
  activeDirectory,
  search,
  onOpenProject,
  onSelectSession,
}: RemoteProjectSearchResultsProps) {
  const {
    setQuery,
    filteredSessions,
    isLoading,
    isError,
    hasNextPage,
    canFetchNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  } = useSessionSearch([], {
    allDirectories: true,
    limit: REMOTE_SEARCH_LIMIT,
    serverId,
    initialQuery: search,
  })
  const { data: pins } = useSessionPins()
  const pinnedKeys = useMemo(
    () => buildPinnedSessionKeys(pins ?? [], serverId),
    [pins, serverId],
  )

  useEffect(() => {
    setQuery(search)
  }, [search, setQuery])

  const needle = search.trim().toLowerCase()
  const normalizedActiveDirectory = normalizeDirectory(activeDirectory)

  const nameMatchedProjects = useMemo(
    () =>
      projects.filter(
        (project) =>
          remoteProjectName(project).toLowerCase().includes(needle) ||
          project.canonical.toLowerCase().includes(needle),
      ),
    [projects, needle],
  )

  const sessionsByProjectId = useMemo(() => {
    const byProjectId = new Map<string, Session[]>()
    for (const session of filteredSessions) {
      const project = findRemoteProjectForSession(projects, session)
      if (!project) continue
      const list = byProjectId.get(project.id)
      if (list) list.push(session)
      else byProjectId.set(project.id, [session])
    }
    return byProjectId
  }, [projects, filteredSessions])

  const visibleProjects = useMemo(() => {
    const nameMatchedIds = new Set(nameMatchedProjects.map((project) => project.id))
    return projects.filter(
      (project) => nameMatchedIds.has(project.id) || sessionsByProjectId.has(project.id),
    )
  }, [projects, nameMatchedProjects, sessionsByProjectId])

  if (isLoading) return <SessionNavStatus>Loading sessions...</SessionNavStatus>
  if (isError) return <SessionNavStatus>Failed to load sessions</SessionNavStatus>
  if (visibleProjects.length === 0 && !hasNextPage) return <SessionNavStatus>No sessions found</SessionNavStatus>

  return (
    <>
      {visibleProjects.map((project) => {
        const matchedSessions = sessionsByProjectId.get(project.id)
        return (
          <RemoteProjectGroup
            key={project.id}
            serverId={serverId}
            project={project}
            isOpen
            isCurrent={isProjectActive(project, activeProjectId, normalizedActiveDirectory)}
            onOpenProject={onOpenProject}
            onSelectSession={onSelectSession}
          >
            {matchedSessions ? (
              <RemoteSessionRows
                serverId={serverId}
                projectLabel={remoteProjectName(project)}
                sessions={matchedSessions}
                pinnedKeys={pinnedKeys}
                isLoading={false}
                isError={false}
                onSelectSession={onSelectSession}
              />
            ) : (
              <RemoteProjectSessions
                serverId={serverId}
                project={project}
                onSelectSession={onSelectSession}
              />
            )}
          </RemoteProjectGroup>
        )
      })}
      {hasNextPage && (
        <SessionNavLink
          onClick={() => {
            if (!isFetchingNextPage && (canFetchNextPage || isFetchNextPageError)) void fetchNextPage()
          }}
        >
          {isFetchingNextPage ? 'Loading more...' : isFetchNextPageError ? 'Retry loading more' : 'Load more'}
        </SessionNavLink>
      )}
    </>
  )
}

interface RemoteProjectNavListProps {
  serverId: string
  isVisible: boolean
  search?: string
  onOpenProject: (path: string) => void
  onSelectSession: (path: string) => void
}

export function RemoteProjectNavList({
  serverId,
  isVisible,
  search = '',
  onOpenProject,
  onSelectSession,
}: RemoteProjectNavListProps) {
  const {
    servers,
    showsInitialLoading: isServersLoading,
    isPaused: serversPaused,
  } = useOpenCodeServers()
  const { statusById } = useOpenCodeServerStatuses()
  const server = servers.find((candidate) => candidate.id === serverId)
  const { directory: activeDirectory, projectId: activeProjectId } = useActiveRemoteDirectory(serverId)

  const { projects, showsInitialLoading, showsError } = useRemoteProjectsByActivity(serverId)
  const trimmedSearch = search.trim()

  if (isServersLoading) return <SessionNavStatus>Loading projects...</SessionNavStatus>
  if (serversPaused && servers.length === 0) return <SessionNavStatus>Servers unavailable</SessionNavStatus>
  if (!server) return <SessionNavStatus>Server not found</SessionNavStatus>
  if (!server.enabled) return <SessionNavStatus>Server is disabled</SessionNavStatus>
  if (showsInitialLoading) return <SessionNavStatus>Loading projects...</SessionNavStatus>
  if (showsError) {
    return (
      <SessionNavStatus>
        {statusById[serverId]?.connected === false ? 'Server unreachable' : 'Could not load projects'}
      </SessionNavStatus>
    )
  }
  if (projects.length === 0) return <SessionNavStatus>No projects</SessionNavStatus>

  if (trimmedSearch) {
    return (
      <RemoteProjectSearchResults
        serverId={serverId}
        projects={projects}
        activeProjectId={activeProjectId}
        activeDirectory={activeDirectory}
        search={trimmedSearch}
        onOpenProject={onOpenProject}
        onSelectSession={onSelectSession}
      />
    )
  }

  return (
    <RemoteProjectGroups
      serverId={serverId}
      projects={projects}
      activeProjectId={activeProjectId}
      activeDirectory={activeDirectory}
      isVisible={isVisible}
      onOpenProject={onOpenProject}
      onSelectSession={onSelectSession}
    />
  )
}
