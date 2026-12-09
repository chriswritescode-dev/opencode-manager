import { useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { ASSISTANT_REPO_ID } from '@opencode-manager/shared/utils'
import { useActiveRemoteDirectory } from '@/hooks/useActiveRemoteDirectory'
import { parseRepoRoute } from '@/lib/navigation'
import { repoQueryOptions } from '@/lib/repoQuery'
import { getDirectoryName, getRepoDisplayName } from '@/lib/utils'

export type WorkbenchLaunchScope = {
  serverId: string
  directory: string
  repoId: number
  projectLabel: string
}

const SERVER_ROUTE_PATTERN = /^\/servers\/([^/]+)/

function parseServerId(pathname: string): string | null {
  const match = SERVER_ROUTE_PATTERN.exec(pathname)
  if (!match) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

export function useWorkbenchLaunchScope(): WorkbenchLaunchScope | null {
  const { pathname } = useLocation()
  const serverRouteId = parseServerId(pathname)
  const isRemote = serverRouteId !== null
  const remote = useActiveRemoteDirectory(serverRouteId ?? LOCAL_OPENCODE_SERVER_ID, {
    enabled: isRemote,
  })

  const routeRepoId = parseRepoRoute(pathname).repoId
  const repoId =
    !isRemote && routeRepoId !== null && routeRepoId !== ASSISTANT_REPO_ID ? routeRepoId : null
  const usesAssistantRepo =
    repoId === null && (!isRemote || (!remote.isPending && remote.directory === null))

  const repoQuery = useQuery({
    ...repoQueryOptions(repoId ?? ASSISTANT_REPO_ID),
    enabled: repoId !== null || usesAssistantRepo,
  })

  if (isRemote && serverRouteId !== null) {
    if (remote.directory !== null) {
      return {
        serverId: serverRouteId,
        directory: remote.directory,
        repoId: ASSISTANT_REPO_ID,
        projectLabel: getDirectoryName(remote.directory),
      }
    }
    if (remote.isPending) return null
  }

  const repo = repoQuery.data
  const directory = repo?.fullPath
  if (!repo || !directory) return null

  return {
    serverId: LOCAL_OPENCODE_SERVER_ID,
    directory,
    repoId: repoId ?? ASSISTANT_REPO_ID,
    projectLabel: repoId !== null ? getRepoDisplayName(repo) : 'Assistant',
  }
}
