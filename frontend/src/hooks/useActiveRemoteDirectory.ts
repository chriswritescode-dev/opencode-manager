import { useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { SessionInfo } from '@opencode-manager/shared/opencode'
import {
  findRemoteProjectForDirectory,
  findRemoteProjectForSession,
  isRemoteProjectRoot,
} from '@/api/opencode'
import { sessionQueryOptions } from '@/hooks/useOpenCode'
import { useRemoteProjects } from '@/hooks/useRemoteProjects'
import { parseActivePickerSession, parseServerProjectRoute } from '@/lib/navigation'

export interface ActiveRemoteDirectory {
  directory: string | null
  projectId: string | null
  isPending: boolean
}

function findCachedSession(
  queryClient: QueryClient,
  sessionID: string,
  serverId: string,
): SessionInfo | undefined {
  const scopedServerId = serverId === LOCAL_OPENCODE_SERVER_ID ? undefined : serverId
  const entries = queryClient.getQueriesData<SessionInfo>({
    queryKey: ['opencode', 'session', sessionID],
  })
  return entries.find(([key]) => key[4] === scopedServerId)?.[1]
}

export function useActiveRemoteDirectory(
  serverId: string,
  { enabled = true }: { enabled?: boolean } = {},
): ActiveRemoteDirectory {
  const { pathname, search } = useLocation()
  const queryClient = useQueryClient()
  const isRemote = serverId !== LOCAL_OPENCODE_SERVER_ID
  const projectRoute = parseServerProjectRoute(pathname, search)
  const activeSession = parseActivePickerSession(pathname)
  const sessionID = isRemote && activeSession.serverId === serverId
    ? activeSession.sessionId
    : undefined
  const cachedSession = useMemo(
    () => (sessionID ? findCachedSession(queryClient, sessionID, serverId) : undefined),
    [queryClient, sessionID, serverId],
  )
  const sessionQuery = useQuery({
    ...sessionQueryOptions(sessionID, undefined, serverId),
    enabled: Boolean(sessionID) && enabled,
    initialData: cachedSession,
  })
  const { projects } = useRemoteProjects(serverId, { enabled: enabled && isRemote })

  if (projectRoute?.serverId === serverId) {
    const routeProject = findRemoteProjectForDirectory(projects, projectRoute.directory)
    const isRoot = routeProject ? isRemoteProjectRoot(routeProject, projectRoute.directory) : false
    return {
      directory: isRoot && routeProject ? routeProject.canonical : projectRoute.directory,
      projectId: isRoot && routeProject ? routeProject.id : null,
      isPending: false,
    }
  }

  const session = sessionQuery.data
  const sessionProject = session ? findRemoteProjectForSession(projects, session) : undefined
  return {
    directory: sessionProject?.canonical ?? session?.location.directory ?? null,
    projectId: sessionProject?.id ?? (session?.projectID || null),
    isPending: Boolean(sessionID) && enabled && sessionQuery.isPending,
  }
}
