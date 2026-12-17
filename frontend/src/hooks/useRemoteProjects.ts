import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { listProjects, rankProjectsBySessionActivity, sortProjectsByUpdatedAt, type OpenCodeProject } from '@/api/opencode'
import { useOpenCodeServers } from '@/hooks/useOpenCodeServers'
import { useSessionsAcrossDirectories } from '@/hooks/useOpenCode'
import { serverScopedKey } from '@/lib/serverScope'
import { cachedListStates } from '@/lib/queryState'

const REMOTE_PROJECT_ACTIVITY_SESSION_LIMIT = 100

export interface UseRemoteProjectsOptions {
  enabled?: boolean
}

export interface UseRemoteProjectsResult {
  projects: OpenCodeProject[]
  showsInitialLoading: boolean
  isFetchingInitial: boolean
  showsError: boolean
  error: Error | null
  refetch: () => void
}

export interface UseRemoteProjectsByActivityResult extends UseRemoteProjectsResult {
  activityById: ReadonlyMap<string, number>
}

export function remoteProjectsQueryOptions(serverId: string) {
  return {
    queryKey: serverScopedKey(['opencode', 'projects'], serverId),
    queryFn: () => listProjects(serverId),
    retry: false,
  }
}

export function useOpenCodeProjects(
  serverId: string,
  options: UseRemoteProjectsOptions = {},
): UseRemoteProjectsResult {
  const enabled = options.enabled ?? true
  const isLocal = serverId === LOCAL_OPENCODE_SERVER_ID
  const { servers } = useOpenCodeServers({ enabled: enabled && !isLocal })
  const isServerEnabled = isLocal
    ? true
    : servers.find((server) => server.id === serverId)?.enabled === true
  const projectsQuery = useQuery({
    ...remoteProjectsQueryOptions(serverId),
    enabled: enabled && isServerEnabled,
  })

  const projects = useMemo(
    () => (Array.isArray(projectsQuery.data) ? sortProjectsByUpdatedAt(projectsQuery.data) : []),
    [projectsQuery.data],
  )
  const { showsInitialLoading, showsError } = cachedListStates(
    projectsQuery.data,
    projectsQuery.isError,
    projectsQuery.isEnabled,
  )
  const isFetchingInitial = projectsQuery.isPending && projectsQuery.fetchStatus === 'fetching'

  return {
    projects,
    showsInitialLoading,
    isFetchingInitial,
    showsError,
    error: projectsQuery.error,
    refetch: projectsQuery.refetch,
  }
}

export function useRemoteProjects(
  serverId: string,
  options: UseRemoteProjectsOptions = {},
): UseRemoteProjectsResult {
  return useOpenCodeProjects(serverId, {
    ...options,
    enabled: (options.enabled ?? true) && serverId !== LOCAL_OPENCODE_SERVER_ID,
  })
}

export function useRemoteProjectsByActivity(
  serverId: string,
  options: UseRemoteProjectsOptions = {},
): UseRemoteProjectsByActivityResult {
  const projectsResult = useRemoteProjects(serverId, options)
  const { data: sessions } = useSessionsAcrossDirectories([], {
    serverId,
    allDirectories: projectsResult.projects.length > 0,
    limit: REMOTE_PROJECT_ACTIVITY_SESSION_LIMIT,
  })

  const activity = useMemo(
    () => rankProjectsBySessionActivity(projectsResult.projects, sessions),
    [projectsResult.projects, sessions],
  )

  const projects = useMemo(() => activity.map((entry) => entry.project), [activity])

  const activityById = useMemo(
    () => new Map(activity.map((entry) => [entry.project.id, entry.activityAt])),
    [activity],
  )

  return {
    ...projectsResult,
    projects,
    activityById,
  }
}
