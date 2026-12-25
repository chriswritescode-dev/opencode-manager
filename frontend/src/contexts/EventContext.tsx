import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQueryClient, useQuery, useQueries } from '@tanstack/react-query'
import {
  cancelForm,
  getSession,
  listActiveSessions,
  listPendingForms,
  listPendingPermissions,
  listShells,
  replyForm,
  replyPermission,
} from '@/api/opencode'
import { listRepos } from '@/api/repos'
import { FetchError } from '@opencode-manager/shared'
import {
  buildServerDirectoryKey,
  LOCAL_OPENCODE_SERVER_ID,
  parseServerDirectoryKey,
  type OpenCodeStreamEvent,
  type SSHHostKeyRequest,
} from '@opencode-manager/shared/schemas'
import { isLocalOpenCodeServer } from '@/contexts/opencode-server-context'
import { useAuth } from '@/hooks/useAuth'
import { useOpenCodeServers } from '@/hooks/useOpenCodeServers'
import { remoteProjectsQueryOptions } from '@/hooks/useRemoteProjects'
import {
  EventContext,
  selectActiveSessionDirectoriesKey,
  type EventContextValue,
  type PendingForm,
  type PendingPermission,
  type SessionExecutionEvent,
  type SSEHealthState,
} from '@/contexts/event-context'
import type { FormAnswer, FormInfo, PermissionReply, PermissionRequest } from '@opencode-manager/shared/opencode'
import type { Repo } from '@/api/types'
import { showToast } from '@/lib/toast'
import { openCodeEventStream, type EventStreamHealthState } from '@/lib/opencode-event-stream'
import { addToSessionKeyedState, removeFromSessionKeyedState } from '@/lib/sessionKeyedState'
import { getServerSessionPath, getSessionPath, parseRepoRoute, parseServerProjectRoute, parseServerSessionRoute } from '@/lib/navigation'
import { serverScopedKey } from '@/lib/serverScope'
import { repoMatchesDirectory } from '@/components/navigation/sidebar-session-tree'
import { changeWalkthroughQueryKey } from '@/hooks/useChangeWalkthrough'
import {
  applySessionGoalEvent,
  invalidateSessionGoalsForLocation,
  SESSION_GOAL_QUERY_ROOT,
} from '@/hooks/useSessionGoals'
import { busyStatusesFromActiveSessions, useSessionStatus } from '@/stores/sessionStatusStore'
import {
  invalidateChildSessionCaches,
  invalidateProviderCachesDebounced,
  invalidateQueryKeysDebounced,
  invalidateRepoGitCachesDebounced,
  invalidateSessionListCachesDebounced,
  OPEN_CODE_MANAGED_CONFIG_QUERY_KEY,
} from '@/lib/queryInvalidation'
import { z } from 'zod'

const STATUS_POLL_INTERVAL_MS = 5000

const cachedSessionLocationSchema = z.object({
  location: z.object({ directory: z.string().optional() }).optional(),
})

const cachedSessionsPageSchema = z.object({
  pages: z
    .array(
      z.object({
        items: z
          .array(
            z.object({
              id: z.string(),
              location: z.object({ directory: z.string().optional() }).optional(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
})

const LOCATION_CATALOG_QUERY_KEYS = [
  ['opencode', 'commands'],
  ['opencode', 'agents'],
  ['opencode', 'skills'],
  ['opencode', 'providers'],
] as const

type PermissionsBySession = Record<string, PendingPermission[]>
type FormsBySession = Record<string, PendingForm[]>

type SessionScopedItem = { id: string; sessionID: string }

const EMPTY_SESSION_IDS: string[] = []

function usePendingSessionIDs(bySession: Record<string, unknown[]>): string[] {
  const idsKey = useMemo(
    () => Object.keys(bySession).filter((sessionID) => (bySession[sessionID]?.length ?? 0) > 0).join('\u0000'),
    [bySession],
  )
  return useMemo(() => (idsKey ? idsKey.split('\u0000') : EMPTY_SESSION_IDS), [idsKey])
}

function groupBySession<T extends SessionScopedItem>(items: T[]): Record<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const existing = groups.get(item.sessionID)
    if (existing) existing.push(item)
    else groups.set(item.sessionID, [item])
  }
  return Object.fromEntries(groups)
}

function sortById<T extends SessionScopedItem>(items: T[]): T[] {
  return [...items].sort((a, b) => a.id.localeCompare(b.id))
}

function isSessionWithinView(
  sessionID: string,
  viewedSessionID: string,
  parents: Map<string, string | null>,
): boolean {
  const visited = new Set<string>()
  let currentID: string | null = sessionID

  while (currentID !== null && !visited.has(currentID)) {
    if (currentID === viewedSessionID) return true
    visited.add(currentID)
    currentID = parents.get(currentID) ?? null
  }

  return false
}

function usePinnedViewedItem<T extends SessionScopedItem>(
  items: T[],
  viewedSessionId: string | null,
  parents: Map<string, string | null>,
): T | null {
  const [pinnedId, setPinnedId] = useState<string | null>(null)

  const selected = useMemo(() => {
    const pinned = pinnedId ? items.find((item) => item.id === pinnedId) ?? null : null
    if (pinned && (viewedSessionId === null || isSessionWithinView(pinned.sessionID, viewedSessionId, parents))) {
      return pinned
    }

    const forViewedSession = viewedSessionId
      ? items.find((item) => isSessionWithinView(item.sessionID, viewedSessionId, parents)) ?? null
      : null
    return forViewedSession ?? pinned ?? items[0] ?? null
  }, [items, viewedSessionId, parents, pinnedId])

  const selectedId = selected?.id ?? null
  if (selectedId !== pinnedId) setPinnedId(selectedId)

  return selected
}

function reconcileBySessionForDirectory<T extends SessionScopedItem & { serverId: string }>(
  prev: Record<string, T[]>,
  directoryKey: string,
  serverId: string,
  items: T[],
  sessionDirectories: ReadonlyMap<string, string>,
) {
  const grouped = groupBySession(items)
  const next = { ...prev }

  for (const sessionID of Object.keys(prev)) {
    if (grouped[sessionID]) continue
    if (sessionDirectories.get(sessionID) !== directoryKey) continue
    if ((prev[sessionID]?.[0]?.serverId ?? LOCAL_OPENCODE_SERVER_ID) === serverId) {
      delete next[sessionID]
    }
  }

  for (const [sessionID, sessionItems] of Object.entries(grouped)) {
    next[sessionID] = sortById(sessionItems)
  }

  return next
}

function withoutSessionKey<T>(bySession: Record<string, T[]>, sessionID: string) {
  if (!(sessionID in bySession)) return bySession
  const next = { ...bySession }
  delete next[sessionID]
  return next
}

function withoutMatchingItems<T>(
  bySession: Record<string, T[]>,
  shouldRemove: (item: NoInfer<T>) => boolean,
): Record<string, T[]> {
  let changed = false
  const next: Record<string, T[]> = {}

  for (const [sessionID, items] of Object.entries(bySession)) {
    const kept = items.filter((item) => !shouldRemove(item))
    if (kept.length === items.length) {
      next[sessionID] = items
      continue
    }
    changed = true
    if (kept.length > 0) next[sessionID] = kept
  }

  return changed ? next : bySession
}

function isUnreachableServerError(cause: unknown): boolean {
  return cause instanceof FetchError
    && (cause.statusCode === 0 || cause.statusCode === 502 || cause.statusCode === 504)
}

async function settlePendingReply(
  reply: () => Promise<void>,
  goneCode: string,
  expiredMessage: string,
): Promise<void> {
  try {
    await reply()
  } catch (error) {
    if (!(error instanceof FetchError && error.code === goneCode)) throw error
    showToast.info(expiredMessage)
  }
}

export function EventProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()
  const sessionParents = useSessionStatus((state) => state.parents)
  const activeSessionDirectoriesKey = useSessionStatus(selectActiveSessionDirectoriesKey)

  const [sshHostKeyRequest, setSSHHostKeyRequest] = useState<SSHHostKeyRequest | null>(null)
  const [sseHealth, setSseHealth] = useState<SSEHealthState>(() => {
    const { isConnected, isHealthy, isStalled } = openCodeEventStream.getHealth()
    return { isConnected, isHealthy, isStalled }
  })

  const respondToSSHHostKey = useCallback(async (requestId: string, approved: boolean) => {
    try {
      const { respondSSHHostKey } = await import('@/api/ssh')
      await respondSSHHostKey(requestId, approved)
      setSSHHostKeyRequest(null)
    } catch {
      showToast.error('Failed to respond to SSH host key verification')
    }
  }, [])

  const handleHealthChange = useCallback((next: EventStreamHealthState) => {
    setSseHealth((prev) => {
      if (prev.isConnected === next.isConnected && prev.isHealthy === next.isHealthy && prev.isStalled === next.isStalled) {
        return prev
      }
      return { isConnected: next.isConnected, isHealthy: next.isHealthy, isStalled: next.isStalled }
    })
  }, [])

  const [permissionsBySession, setPermissionsBySession] = useState<PermissionsBySession>({})
  const [formsBySession, setFormsBySession] = useState<FormsBySession>({})
  const [showPermissionDialog, setShowPermissionDialog] = useState(true)

  const prunePendingActions = useCallback(
    (shouldRemove: (item: { sessionID: string; serverId: string }) => boolean) => {
      setPermissionsBySession((prev) => withoutMatchingItems(prev, shouldRemove))
      setFormsBySession((prev) => withoutMatchingItems(prev, shouldRemove))
    },
    [],
  )

  const prevPermissionCountRef = useRef(0)
  const permissionsBySessionRef = useRef<PermissionsBySession>({})
  const formsBySessionRef = useRef<FormsBySession>({})
  const initialFetchDoneRef = useRef(false)
  const statusSyncVersionRef = useRef(0)
  const remoteStatusSyncVersionsRef = useRef(new Map<string, number>())
  const streamConnectedRef = useRef(false)
  const reconciledRemoteServerIdsRef = useRef(new Set<string>())
  const statusPollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const subscriptionRef = useRef<ReturnType<typeof openCodeEventStream.subscribeGlobalMonitor> | null>(null)
  const reposRef = useRef<typeof repos>(null)
  const ancestryInFlightRef = useRef<Map<string, Promise<void>>>(new Map())
  const executionListenersRef = useRef(new Set<(event: SessionExecutionEvent) => void>())
  const mountedRef = useRef(true)
  const forgottenSessionIDsRef = useRef(new Set<string>())
  const reconciledActiveDirectoriesRef = useRef(new Set<string>())
  const viewedRouteRef = useRef({ pathname: location.pathname, search: location.search })

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const { isAuthenticated } = useAuth()
  const { data: repos } = useQuery({
    queryKey: ['repos'],
    queryFn: listRepos,
    enabled: isAuthenticated,
  })

  const { servers, isSuccess: serversLoaded } = useOpenCodeServers({ enabled: isAuthenticated })
  const enabledRemoteServers = useMemo(() => servers.filter((server) => server.enabled), [servers])
  const enabledRemoteServersRef = useRef(enabledRemoteServers)
  useEffect(() => {
    enabledRemoteServersRef.current = enabledRemoteServers
  }, [enabledRemoteServers])
  const serversLoadedRef = useRef(serversLoaded)
  useEffect(() => {
    serversLoadedRef.current = serversLoaded
  }, [serversLoaded])
  const isRemoteServerDisabled = useCallback((serverId: string): boolean => {
    return serversLoadedRef.current
      && !isLocalOpenCodeServer(serverId)
      && !enabledRemoteServersRef.current.some((server) => server.id === serverId)
  }, [])
  const remoteProjectQueries = useQueries({
    queries: enabledRemoteServers.map((server) => ({
      ...remoteProjectsQueryOptions(server.id),
      enabled: isAuthenticated,
    })),
  })
  const remoteProjectDirectoriesKey = useMemo(() => {
    if (!isAuthenticated) return ''
    const keys = new Set<string>()
    enabledRemoteServers.forEach((server, index) => {
      for (const project of remoteProjectQueries[index]?.data ?? []) {
        if (project.canonical) keys.add(buildServerDirectoryKey(server.id, project.canonical))
        for (const sandbox of project.sandboxes ?? []) {
          if (sandbox) keys.add(buildServerDirectoryKey(server.id, sandbox))
        }
      }
    })
    return [...keys].sort().join('\n')
  }, [isAuthenticated, enabledRemoteServers, remoteProjectQueries])

  const allPermissions = useMemo(() => Object.values(permissionsBySession).flat(), [permissionsBySession])
  const allForms = useMemo(() => Object.values(formsBySession).flat(), [formsBySession])

  const pendingPermissionSessionIDs = usePendingSessionIDs(permissionsBySession)
  const pendingFormSessionIDs = usePendingSessionIDs(formsBySession)

  useEffect(() => {
    if (!serversLoaded) return
    const enabledServerIds = new Set(enabledRemoteServers.map((server) => server.id))
    prunePendingActions((item) => !isLocalOpenCodeServer(item.serverId) && !enabledServerIds.has(item.serverId))
  }, [enabledRemoteServers, serversLoaded, prunePendingActions])

  useEffect(() => {
    permissionsBySessionRef.current = permissionsBySession
  }, [permissionsBySession])

  useEffect(() => {
    formsBySessionRef.current = formsBySession
  }, [formsBySession])

  useEffect(() => {
    viewedRouteRef.current = { pathname: location.pathname, search: location.search }
  }, [location.pathname, location.search])

  const viewedSessionId = useMemo(
    () => parseServerSessionRoute(location.pathname)?.sessionId ?? parseRepoRoute(location.pathname).sessionId,
    [location.pathname],
  )

  const currentPermission = usePinnedViewedItem(allPermissions, viewedSessionId, sessionParents)

  const currentForm = usePinnedViewedItem(allForms, viewedSessionId, sessionParents)

  const rememberSessionDirectory = useCallback((
    sessionID: string,
    directory?: string,
    serverId: string = LOCAL_OPENCODE_SERVER_ID,
  ) => {
    if (!directory) return
    const state = useSessionStatus.getState()
    state.setSessionServer(sessionID, serverId)
    state.setSessionDirectory(sessionID, buildServerDirectoryKey(serverId, directory))
  }, [])

  const findCachedSessionDirectory = useCallback((sessionID: string): string | null => {
    const cache = queryClient.getQueryCache()
    const queries = cache.getAll()

    let directory: string | undefined

    for (const query of queries) {
      const key = query.queryKey
      if (key[0] !== 'opencode' || key[1] !== 'session' || key[2] !== sessionID) continue

      const sessionData = cachedSessionLocationSchema.safeParse(query.state.data)
      const keyDirectory = z.string().safeParse(key[3])
      const resolvedDirectory = (sessionData.success ? sessionData.data.location?.directory : undefined)
        ?? (keyDirectory.success ? keyDirectory.data : undefined)
      if (resolvedDirectory) {
        directory = resolvedDirectory
        break
      }
    }

    if (!directory) {
      for (const query of queries) {
        const key = query.queryKey
        if (key[0] !== 'opencode' || key[1] !== 'sessions') continue

        const sessionsData = cachedSessionsPageSchema.safeParse(query.state.data)
        if (!sessionsData.success) continue

        const pages = sessionsData.data.pages
        if (!Array.isArray(pages)) continue

        for (const page of pages) {
          const found = page.items?.find(s => s.id === sessionID)
          if (found?.location?.directory) {
            directory = found.location.directory
            break
          }
        }
        if (directory) break
      }
    }

    return directory ?? null
  }, [queryClient])

  const findSessionDirectoryKey = useCallback((sessionID: string): string | null => {
    const remembered = useSessionStatus.getState().directories.get(sessionID)
    if (remembered) return remembered
    return findCachedSessionDirectory(sessionID)
  }, [findCachedSessionDirectory])

  const findSessionDirectory = useCallback((sessionID: string): string | null => {
    const key = findSessionDirectoryKey(sessionID)
    return key ? parseServerDirectoryKey(key).directory : null
  }, [findSessionDirectoryKey])

  const getRepoIdForSession = useCallback((sessionID: string): number | null => {
    if (!repos) return null
    if (useSessionStatus.getState().sessionServers.has(sessionID)) return null
    const key = findSessionDirectoryKey(sessionID)
    if (!key) return null
    const { serverId, directory } = parseServerDirectoryKey(key)
    if (!isLocalOpenCodeServer(serverId)) return null
    const repo = repos.find(r => repoMatchesDirectory(r, directory))
    return repo?.id ?? null
  }, [repos, findSessionDirectoryKey])

  const currentPermissionDirectory = useMemo(
    () => (currentPermission ? findSessionDirectory(currentPermission.sessionID) : null),
    [currentPermission, findSessionDirectory],
  )

  const currentIsFromDifferentSession = viewedSessionId !== null
    && currentPermission !== null
    && !isSessionWithinView(currentPermission.sessionID, viewedSessionId, sessionParents)

  const addPermission = useCallback((permission: PermissionRequest, serverId: string) => {
    addToSessionKeyedState(setPermissionsBySession, { ...permission, serverId })
  }, [])

  const removePermission = useCallback((permissionID: string, sessionID?: string) => {
    removeFromSessionKeyedState(setPermissionsBySession, permissionID, sessionID)
  }, [])

  const addForm = useCallback((form: FormInfo, serverId: string) => {
    addToSessionKeyedState(setFormsBySession, { ...form, serverId })
  }, [])

  const removeForm = useCallback((formID: string, sessionID?: string) => {
    removeFromSessionKeyedState(setFormsBySession, formID, sessionID)
  }, [])

  const forgetPendingActionsForSession = useCallback((sessionID: string) => {
    forgottenSessionIDsRef.current.add(sessionID)
    setPermissionsBySession((prev) => withoutSessionKey(prev, sessionID))
    setFormsBySession((prev) => withoutSessionKey(prev, sessionID))
  }, [])

  const reconcilePermissionsForDirectory = useCallback((
    directory: string,
    permissions: PermissionRequest[],
    serverId: string,
  ) => {
    if (isRemoteServerDisabled(serverId)) return
    const keptPermissions = permissions.filter(
      (permission) => !forgottenSessionIDsRef.current.has(permission.sessionID),
    )
    keptPermissions.forEach(permission => {
      rememberSessionDirectory(permission.sessionID, directory, serverId)
    })

    setPermissionsBySession(prev =>
      reconcileBySessionForDirectory(
        prev,
        buildServerDirectoryKey(serverId, directory),
        serverId,
        keptPermissions.map(permission => ({ ...permission, serverId })),
        useSessionStatus.getState().directories,
      ),
    )
  }, [rememberSessionDirectory, isRemoteServerDisabled])

  const reconcileFormsForDirectory = useCallback((
    directory: string,
    forms: FormInfo[],
    serverId: string,
  ) => {
    if (isRemoteServerDisabled(serverId)) return
    const keptForms = forms.filter((form) => !forgottenSessionIDsRef.current.has(form.sessionID))
    keptForms.forEach(form => {
      rememberSessionDirectory(form.sessionID, directory, serverId)
    })

    setFormsBySession(prev =>
      reconcileBySessionForDirectory(
        prev,
        buildServerDirectoryKey(serverId, directory),
        serverId,
        keptForms.map(form => ({ ...form, serverId })),
        useSessionStatus.getState().directories,
      ),
    )
  }, [rememberSessionDirectory, isRemoteServerDisabled])

  const replyToPermission = useCallback(async (
    permissionID: string,
    sessionID: string,
    response: PermissionReply,
    message?: string,
  ) => {
    const permission = allPermissions.find(candidate => candidate.id === permissionID)
    await settlePendingReply(
      () => replyPermission(sessionID, permissionID, response, message, permission?.serverId),
      'PermissionNotFoundError',
      'Permission request expired',
    )
    removePermission(permissionID, sessionID)
  }, [allPermissions, removePermission])

  const replyToForm = useCallback(async (formID: string, answer: FormAnswer) => {
    const form = Object.values(formsBySession).flat().find(f => f.id === formID)
    if (!form) throw new Error('Form not found')
    await settlePendingReply(
      () => replyForm(form.sessionID, formID, answer, form.serverId),
      'FormNotFoundError',
      'Form expired',
    )
    removeForm(formID, form.sessionID)
  }, [formsBySession, removeForm])

  const cancelPendingForm = useCallback(async (formID: string) => {
    const form = Object.values(formsBySession).flat().find(f => f.id === formID)
    if (!form) throw new Error('Form not found')
    await settlePendingReply(
      () => cancelForm(form.sessionID, formID, form.serverId),
      'FormNotFoundError',
      'Form expired',
    )
    removeForm(formID, form.sessionID)
  }, [formsBySession, removeForm])

  const hasPermissionsForSession = useCallback((sessionID: string): boolean => {
    return (permissionsBySession[sessionID]?.length ?? 0) > 0
  }, [permissionsBySession])

  const getPermissionForToolCall = useCallback((
    toolCallID: string,
    messageID?: string,
  ): PermissionRequest | null => {
    const match = allPermissions.find(
      (permission) =>
        permission.source?.type === 'tool' &&
        permission.source.id === toolCallID &&
        (messageID === undefined || permission.source.messageID === messageID),
    )
    return match ?? null
  }, [allPermissions])

  const getFormForSession = useCallback((sessionID: string): FormInfo | null => {
    return formsBySession[sessionID]?.[0] ?? null
  }, [formsBySession])

  const hasFormsForSession = useCallback((sessionID: string): boolean => {
    return (formsBySession[sessionID]?.length ?? 0) > 0
  }, [formsBySession])

  const navigateToSession = useCallback((sessionID: string, serverId: string) => {
    let targetPath: string
    if (isLocalOpenCodeServer(serverId)) {
      const repoId = getRepoIdForSession(sessionID)
      if (repoId === null) return
      targetPath = getSessionPath(repoId, sessionID)
    } else {
      targetPath = getServerSessionPath(serverId, sessionID)
    }
    if (`${window.location.pathname}${window.location.search}` !== targetPath) {
      navigate(targetPath)
    }
  }, [getRepoIdForSession, navigate])

  const navigateToCurrentForm = useCallback(() => {
    if (!currentForm) return
    navigateToSession(currentForm.sessionID, currentForm.serverId)
  }, [currentForm, navigateToSession])

  const navigateToCurrentPermission = useCallback(() => {
    if (!currentPermission) return
    navigateToSession(currentPermission.sessionID, currentPermission.serverId)
  }, [currentPermission, navigateToSession])

  const navigateToCurrentPermissionRef = useRef(navigateToCurrentPermission)
  const currentIsFromDifferentSessionRef = useRef(currentIsFromDifferentSession)
  const viewedSessionIdRef = useRef(viewedSessionId)
  navigateToCurrentPermissionRef.current = navigateToCurrentPermission
  currentIsFromDifferentSessionRef.current = currentIsFromDifferentSession
  viewedSessionIdRef.current = viewedSessionId

  useEffect(() => {
    const permissionCount = allPermissions.length
    if (permissionCount > prevPermissionCountRef.current && permissionCount > 0 && !showPermissionDialog) {
      showToast.info(`${permissionCount} pending permission${permissionCount > 1 ? 's' : ''}`, {
        duration: 5000,
        action: {
          label: 'View',
          onClick: () => {
            setShowPermissionDialog(true)
            if (currentIsFromDifferentSessionRef.current || viewedSessionIdRef.current === null) {
              navigateToCurrentPermissionRef.current()
            }
          },
        },
      })
    }
    prevPermissionCountRef.current = permissionCount
  }, [allPermissions.length, showPermissionDialog])

  const resolveViewedRemoteDirectoryKey = useCallback((): string | null => {
    const { pathname, search } = viewedRouteRef.current
    const projectRoute = parseServerProjectRoute(pathname, search)
    if (projectRoute) return buildServerDirectoryKey(projectRoute.serverId, projectRoute.directory)
    const sessionRoute = parseServerSessionRoute(pathname)
    if (!sessionRoute) return null
    const remembered = useSessionStatus.getState().directories.get(sessionRoute.sessionId)
    if (remembered) return remembered
    const cached = findCachedSessionDirectory(sessionRoute.sessionId)
    return cached ? buildServerDirectoryKey(sessionRoute.serverId, cached) : null
  }, [findCachedSessionDirectory])

  const collectActiveRemoteDirectoryKeys = useCallback((): Set<string> => {
    const state = useSessionStatus.getState()
    const keys = new Set<string>()
    const addKey = (key: string | null | undefined) => {
      if (!key) return
      if (isLocalOpenCodeServer(parseServerDirectoryKey(key).serverId)) return
      keys.add(key)
    }
    for (const key of selectActiveSessionDirectoriesKey(state).split('\n')) addKey(key)
    for (const bySession of [permissionsBySessionRef.current, formsBySessionRef.current]) {
      for (const [sessionID, items] of Object.entries(bySession)) {
        if (items.length === 0) continue
        addKey(state.directories.get(sessionID))
      }
    }
    addKey(resolveViewedRemoteDirectoryKey())
    return keys
  }, [resolveViewedRemoteDirectoryKey])

  const filterTrackedDirectories = useCallback((directories: string[]): string[] => {
    const activeRemoteDirectories = collectActiveRemoteDirectoryKeys()
    return directories.filter((key) => {
      if (isLocalOpenCodeServer(parseServerDirectoryKey(key).serverId)) return true
      return activeRemoteDirectories.has(key)
    })
  }, [collectActiveRemoteDirectoryKeys])

  const reconcilePendingActionsForDirectories = useCallback(async (trackedDirectories: string[]) => {
    await Promise.all(filterTrackedDirectories(trackedDirectories).map(async (key) => {
      const { serverId, directory } = parseServerDirectoryKey(key)
      try {
        const [pendingPermissions, pendingForms] = await Promise.all([
          listPendingPermissions(directory, serverId),
          listPendingForms(directory, serverId),
        ])
        reconcilePermissionsForDirectory(directory, pendingPermissions, serverId)
        reconcileFormsForDirectory(directory, pendingForms, serverId)
      } catch (error) {
        if (!isLocalOpenCodeServer(serverId) && isUnreachableServerError(error)) {
          prunePendingActions((item) => item.serverId === serverId)
        }
        if (import.meta.env.DEV) {
          console.warn(`Failed to fetch pending actions for ${directory}:`, error)
        }
      }
    }))
  }, [reconcilePermissionsForDirectory, reconcileFormsForDirectory, prunePendingActions, filterTrackedDirectories])

  const collectTrackedDirectories = useCallback((): string[] => {
    const directories = new Set<string>()
    for (const repo of reposRef.current ?? []) {
      if (repo.fullPath) directories.add(repo.fullPath)
    }
    for (const directory of useSessionStatus.getState().directories.values()) {
      if (directory) directories.add(directory)
    }
    return [...directories]
  }, [])

  const reconcilePendingActionsForServer = useCallback(async (
    serverId: string,
    extraDirectories: string[] = [],
  ) => {
    const directoryKeys = new Set(
      [...collectTrackedDirectories(), ...extraDirectories]
        .filter((key) => parseServerDirectoryKey(key).serverId === serverId),
    )

    const unresolvedSessionIDs = new Set<string>()
    for (const bySession of [permissionsBySessionRef.current, formsBySessionRef.current]) {
      for (const [sessionID, items] of Object.entries(bySession)) {
        if (!items.some((item: { serverId: string }) => item.serverId === serverId)) continue
        if (findSessionDirectoryKey(sessionID) !== null) continue
        unresolvedSessionIDs.add(sessionID)
      }
    }

    if (unresolvedSessionIDs.size > 0) {
      await Promise.all([...unresolvedSessionIDs].map(async (sessionID) => {
        try {
          const session = await getSession(sessionID, serverId)
          rememberSessionDirectory(sessionID, session.location.directory, serverId)
          directoryKeys.add(buildServerDirectoryKey(serverId, session.location.directory))
        } catch (error) {
          if (error instanceof FetchError && error.statusCode === 404) {
            forgetPendingActionsForSession(sessionID)
          }
        }
      }))
    }

    await reconcilePendingActionsForDirectories([...directoryKeys])
  }, [
    collectTrackedDirectories,
    findSessionDirectoryKey,
    rememberSessionDirectory,
    forgetPendingActionsForSession,
    reconcilePendingActionsForDirectories,
  ])

  const resolveSessionAncestry = useCallback(async (
    sessionIDs: string[],
    serverId: string = LOCAL_OPENCODE_SERVER_ID,
  ) => {
    const resolveUp = async (startID: string): Promise<void> => {
      let currentID: string | null = startID
      const visited = new Set<string>()
      while (currentID !== null) {
        if (visited.has(currentID)) return
        visited.add(currentID)

        const parents = useSessionStatus.getState().parents
        if (parents.has(currentID)) {
          currentID = parents.get(currentID) ?? null
          continue
        }

        const inFlight = ancestryInFlightRef.current.get(currentID)
        if (inFlight) {
          await inFlight
          const resolvedParents = useSessionStatus.getState().parents
          if (!resolvedParents.has(currentID)) return
          currentID = resolvedParents.get(currentID) ?? null
          continue
        }

        const lookupID = currentID
        const lookup = getSession(lookupID, serverId)
          .then((session) => {
            useSessionStatus.getState().setSessionParent(lookupID, session.parentID ?? null)
            useSessionStatus.getState().setSessionServer(lookupID, serverId)
            useSessionStatus.getState().setSessionProject(lookupID, session.projectID)
            useSessionStatus.getState().setSessionDirectory(
              lookupID,
              buildServerDirectoryKey(serverId, session.location.directory),
            )
          })
          .catch((error) => {
            if (import.meta.env.DEV) {
              console.warn(`Failed to resolve session ancestry for ${lookupID}:`, error)
            }
          })
          .finally(() => {
            ancestryInFlightRef.current.delete(lookupID)
          })
        ancestryInFlightRef.current.set(lookupID, lookup)
        await lookup

        const resolvedParents = useSessionStatus.getState().parents
        if (!resolvedParents.has(lookupID)) return
        currentID = resolvedParents.get(lookupID) ?? null
      }
    }

    await Promise.allSettled(sessionIDs.map((sessionID) => resolveUp(sessionID)))
  }, [])

  const subscribeExecutionEvents = useCallback((listener: (event: SessionExecutionEvent) => void) => {
    executionListenersRef.current.add(listener)
    return () => {
      executionListenersRef.current.delete(listener)
    }
  }, [])

  const emitExecutionEvent = useCallback((event: SessionExecutionEvent) => {
    for (const listener of [...executionListenersRef.current]) {
      listener(event)
    }
  }, [])

  const emitAfterAncestry = useCallback((
    sessionID: string,
    serverId: string,
    event: SessionExecutionEvent,
  ) => {
    if (useSessionStatus.getState().parents.has(sessionID)) {
      emitExecutionEvent(event)
      return
    }
    void resolveSessionAncestry([sessionID], serverId).finally(() => {
      if (mountedRef.current) emitExecutionEvent(event)
    })
  }, [emitExecutionEvent, resolveSessionAncestry])

  const syncRunningShells = useCallback(async (trackedDirectories: string[]) => {
    await Promise.all(filterTrackedDirectories(trackedDirectories).map(async (key) => {
      const { serverId, directory } = parseServerDirectoryKey(key)
      const token = useSessionStatus.getState().beginShellSnapshot()
      try {
        const shells = await listShells(directory, serverId)
        const runningShells = shells.flatMap((shell) => {
          const sessionID = z.string().safeParse(shell.metadata.sessionID)
          if (shell.status !== 'running' || !sessionID.success) return []
          return [{ id: shell.id, sessionID: sessionID.data }]
        })
        useSessionStatus.getState().replaceRunningShells(key, runningShells, token)
        await resolveSessionAncestry(runningShells.map((shell) => shell.sessionID), serverId)
      } catch (error) {
        useSessionStatus.getState().endShellSnapshot(token)
        if (import.meta.env.DEV) {
          console.warn(`Failed to fetch running shells for ${directory}:`, error)
        }
      }
    }))
  }, [resolveSessionAncestry, filterTrackedDirectories])

  useEffect(() => {
    const activeDirectories = activeSessionDirectoriesKey ? activeSessionDirectoriesKey.split('\n') : []
    const alreadyReconciled = reconciledActiveDirectoriesRef.current
    const newlyActive = activeDirectories.filter((key) => !alreadyReconciled.has(key))
    reconciledActiveDirectoriesRef.current = new Set(activeDirectories)
    const remoteDirectories = newlyActive.filter(
      (key) => !isLocalOpenCodeServer(parseServerDirectoryKey(key).serverId),
    )
    if (remoteDirectories.length === 0) return
    void reconcilePendingActionsForDirectories(remoteDirectories)
    void syncRunningShells(remoteDirectories)
  }, [activeSessionDirectoriesKey, reconcilePendingActionsForDirectories, syncRunningShells])

  const fetchInitialPendingData = useCallback(async () => {
    const reposToUse = reposRef.current
    if (!reposToUse || reposToUse.length === 0) return

    await reconcilePendingActionsForDirectories([...new Set(reposToUse.map(r => r.fullPath))])
  }, [reconcilePendingActionsForDirectories])

  const fetchInitialSessionStatuses = useCallback(async () => {
    const syncVersion = ++statusSyncVersionRef.current
    const snapshotToken = useSessionStatus.getState().beginStatusSnapshot()

    try {
      const active = await listActiveSessions()
      if (statusSyncVersionRef.current !== syncVersion) {
        useSessionStatus.getState().endStatusSnapshot(snapshotToken)
        return
      }
      const busyBeforeSnapshot = new Set<string>()
      for (const [sessionID, status] of useSessionStatus.getState().statuses.entries()) {
        if (status.type === 'idle') continue
        if (useSessionStatus.getState().sessionServers.has(sessionID)) continue
        busyBeforeSnapshot.add(sessionID)
      }
      useSessionStatus.getState().replaceStatuses(
        busyStatusesFromActiveSessions(active),
        snapshotToken,
      )
      const knownAfterSnapshot = useSessionStatus.getState().knownSessions
      const becameUnknown = [...busyBeforeSnapshot].filter(
        (sessionID) => !knownAfterSnapshot.has(sessionID),
      )
      if (becameUnknown.length > 0) {
        invalidateChildSessionCaches(queryClient, becameUnknown)
      }
      await resolveSessionAncestry(Object.keys(active))
    } catch (error) {
      useSessionStatus.getState().endStatusSnapshot(snapshotToken)
      if (import.meta.env.DEV) {
        console.warn('Failed to fetch active sessions:', error)
      }
    }
  }, [queryClient, resolveSessionAncestry])

  const invalidateRemoteStatusSyncs = useCallback(() => {
    const versions = remoteStatusSyncVersionsRef.current
    for (const [serverId, version] of versions.entries()) {
      versions.set(serverId, version + 1)
    }
  }, [])

  const reconcileRemoteSessionStatuses = useCallback(async (serverId: string) => {
    const versions = remoteStatusSyncVersionsRef.current
    const syncVersion = (versions.get(serverId) ?? 0) + 1
    versions.set(serverId, syncVersion)
    const snapshotToken = useSessionStatus.getState().beginStatusSnapshot()

    try {
      const active = await listActiveSessions(serverId)
      if (versions.get(serverId) !== syncVersion) {
        useSessionStatus.getState().endStatusSnapshot(snapshotToken)
        return
      }
      useSessionStatus.getState().replaceServerStatuses(
        serverId,
        busyStatusesFromActiveSessions(active),
        snapshotToken,
      )
      await resolveSessionAncestry(Object.keys(active), serverId)
    } catch (error) {
      useSessionStatus.getState().endStatusSnapshot(snapshotToken)
      if (import.meta.env.DEV) {
        console.warn(`Failed to fetch active sessions for ${serverId}:`, error)
      }
    }
  }, [resolveSessionAncestry])

  const reconcileRemoteDirectoryActivity = useCallback(async (
    serverId: string,
    extraDirectories: string[] = [],
  ) => {
    await reconcileRemoteSessionStatuses(serverId)
    const directories = [...new Set([...collectTrackedDirectories(), ...extraDirectories])].filter(
      (key) => parseServerDirectoryKey(key).serverId === serverId,
    )
    await Promise.all([
      reconcilePendingActionsForServer(serverId, directories),
      syncRunningShells(directories),
    ])
  }, [reconcileRemoteSessionStatuses, reconcilePendingActionsForServer, collectTrackedDirectories, syncRunningShells])

  const reconcileRemoteServersOnce = useCallback(async (serversToReconcile: Array<{ id: string }>) => {
    const reconciled = reconciledRemoteServerIdsRef.current
    const newServers = serversToReconcile.filter((server) => {
      if (reconciled.has(server.id)) return false
      reconciled.add(server.id)
      return true
    })
    await Promise.all(newServers.map((server) => reconcileRemoteDirectoryActivity(server.id)))
  }, [reconcileRemoteDirectoryActivity])

  useEffect(() => {
    const enabledIds = new Set(enabledRemoteServers.map((server) => server.id))
    for (const serverId of reconciledRemoteServerIdsRef.current) {
      if (!enabledIds.has(serverId)) reconciledRemoteServerIdsRef.current.delete(serverId)
    }
    if (!streamConnectedRef.current) return
    void reconcileRemoteServersOnce(enabledRemoteServers)
  }, [enabledRemoteServers, reconcileRemoteServersOnce])

  const stopStatusPoll = useCallback(() => {
    if (statusPollIntervalRef.current === null) return
    clearInterval(statusPollIntervalRef.current)
    statusPollIntervalRef.current = null
  }, [])

  const startStatusPoll = useCallback(() => {
    stopStatusPoll()
    statusPollIntervalRef.current = setInterval(() => {
      void fetchInitialSessionStatuses()
    }, STATUS_POLL_INTERVAL_MS)
  }, [fetchInitialSessionStatuses, stopStatusPoll])

  const syncPermissionsForSession = useCallback(async (
    directory: string,
    sessionID: string,
    serverId: string = LOCAL_OPENCODE_SERVER_ID,
  ) => {
    const pendingPermissions = await listPendingPermissions(directory, serverId)
    rememberSessionDirectory(sessionID, directory, serverId)
    reconcilePermissionsForDirectory(directory, pendingPermissions, serverId)
  }, [rememberSessionDirectory, reconcilePermissionsForDirectory])

  const syncFormsForSession = useCallback(async (
    directory: string,
    sessionID: string,
    serverId: string = LOCAL_OPENCODE_SERVER_ID,
  ) => {
    const pendingForms = await listPendingForms(directory, serverId)
    rememberSessionDirectory(sessionID, directory, serverId)
    reconcileFormsForDirectory(directory, pendingForms, serverId)
  }, [rememberSessionDirectory, reconcileFormsForDirectory])

  useEffect(() => {
    if (!isAuthenticated) return

    const handleSSEMessage = (event: OpenCodeStreamEvent) => {
      const serverId = event.serverId ?? LOCAL_OPENCODE_SERVER_ID

      const goalEvent = { type: event.type, data: 'data' in event ? event.data : null }
      if (applySessionGoalEvent(queryClient, goalEvent, serverId)) return

      switch (event.type) {
        case 'permission.asked': {
          const request = event.data
          rememberSessionDirectory(request.sessionID, event.directory, serverId)
          addPermission(request, serverId)
          if (!useSessionStatus.getState().parents.has(request.sessionID)) {
            void resolveSessionAncestry([request.sessionID], serverId)
          }
          break
        }
        case 'permission.replied': {
          const { requestID, sessionID } = event.data
          removePermission(requestID, sessionID)
          break
        }
        case 'form.created': {
          const form = event.data.form
          rememberSessionDirectory(form.sessionID, event.directory, serverId)
          addForm(form, serverId)
          if (!useSessionStatus.getState().parents.has(form.sessionID)) {
            void resolveSessionAncestry([form.sessionID], serverId)
          }
          break
        }
        case 'form.replied':
        case 'form.cancelled': {
          const { id, sessionID } = event.data
          removeForm(id, sessionID)
          break
        }
        case 'session.status': {
          const { sessionID, status } = event.data
          useSessionStatus.getState().setSessionServer(sessionID, serverId)
          rememberSessionDirectory(sessionID, event.directory, serverId)
          useSessionStatus.getState().setStatus(sessionID, status)
          break
        }
        case 'session.idle': {
          useSessionStatus.getState().setSessionServer(event.data.sessionID, serverId)
          rememberSessionDirectory(event.data.sessionID, event.directory, serverId)
          useSessionStatus.getState().setStatus(event.data.sessionID, { type: 'idle' })
          break
        }
        case 'session.compaction.started': {
          useSessionStatus.getState().beginCompaction(event.data.sessionID)
          break
        }
        case 'session.compaction.ended':
        case 'session.compaction.failed': {
          useSessionStatus.getState().endCompaction(event.data.sessionID)
          break
        }
        case 'session.execution.started': {
          useSessionStatus.getState().setSessionServer(event.data.sessionID, serverId)
          rememberSessionDirectory(event.data.sessionID, event.directory, serverId)
          useSessionStatus.getState().clearOutcome(event.data.sessionID)
          useSessionStatus.getState().setStatus(event.data.sessionID, { type: 'busy' })
          emitExecutionEvent({
            type: 'started',
            sessionID: event.data.sessionID,
            serverId,
            directory: event.directory,
          })
          break
        }
        case 'session.execution.succeeded': {
          useSessionStatus.getState().setSessionServer(event.data.sessionID, serverId)
          useSessionStatus.getState().setOutcome(event.data.sessionID, 'succeeded')
          useSessionStatus.getState().setStatus(event.data.sessionID, { type: 'idle' })
          rememberSessionDirectory(event.data.sessionID, event.directory, serverId)
          const projectID = useSessionStatus.getState().sessionProjects.get(event.data.sessionID)
          invalidateSessionListCachesDebounced(queryClient, event.directory, serverId, undefined, projectID)
          queryClient.invalidateQueries({ queryKey: changeWalkthroughQueryKey(event.data.sessionID) })
          emitAfterAncestry(event.data.sessionID, serverId, {
            type: 'succeeded',
            sessionID: event.data.sessionID,
            serverId,
            directory: event.directory,
          })
          break
        }
        case 'session.execution.failed': {
          useSessionStatus.getState().setSessionServer(event.data.sessionID, serverId)
          useSessionStatus.getState().setOutcome(event.data.sessionID, 'failed')
          useSessionStatus.getState().setStatus(event.data.sessionID, { type: 'idle' })
          rememberSessionDirectory(event.data.sessionID, event.directory, serverId)
          const projectID = useSessionStatus.getState().sessionProjects.get(event.data.sessionID)
          invalidateSessionListCachesDebounced(queryClient, event.directory, serverId, undefined, projectID)
          queryClient.invalidateQueries({ queryKey: changeWalkthroughQueryKey(event.data.sessionID) })
          emitAfterAncestry(event.data.sessionID, serverId, {
            type: 'failed',
            sessionID: event.data.sessionID,
            serverId,
            directory: event.directory,
            error: event.data.error?.message || 'Session failed',
          })
          break
        }
        case 'session.execution.interrupted': {
          useSessionStatus.getState().setSessionServer(event.data.sessionID, serverId)
          useSessionStatus.getState().setOutcome(event.data.sessionID, 'interrupted')
          useSessionStatus.getState().setStatus(event.data.sessionID, { type: 'idle' })
          const projectID = useSessionStatus.getState().sessionProjects.get(event.data.sessionID)
          invalidateSessionListCachesDebounced(queryClient, event.directory, serverId, undefined, projectID)
          queryClient.invalidateQueries({ queryKey: changeWalkthroughQueryKey(event.data.sessionID) })
          emitExecutionEvent({
            type: 'interrupted',
            sessionID: event.data.sessionID,
            serverId,
            directory: event.directory,
          })
          break
        }
        case 'session.deleted': {
          const projectID = useSessionStatus.getState().sessionProjects.get(event.data.sessionID)
          useSessionStatus.getState().forgetSession(event.data.sessionID)
          forgetPendingActionsForSession(event.data.sessionID)
          invalidateSessionListCachesDebounced(queryClient, event.directory, serverId, undefined, projectID)
          emitExecutionEvent({
            type: 'deleted',
            sessionID: event.data.sessionID,
            serverId,
          })
          break
        }
        case 'session.created': {
          useSessionStatus.getState().setSessionServer(event.data.sessionID, serverId)
          useSessionStatus.getState().setSessionProject(event.data.sessionID, event.data.projectID)
          invalidateSessionListCachesDebounced(queryClient, event.directory, serverId, undefined, event.data.projectID)
          if (event.data.parentID !== undefined) {
            useSessionStatus.getState().setSessionParent(event.data.sessionID, event.data.parentID)
          }
          break
        }
        case 'session.moved': {
          const previousProjectID = useSessionStatus.getState().sessionProjects.get(event.data.sessionID)
          useSessionStatus.getState().setSessionProject(event.data.sessionID, event.data.projectID)
          if (previousProjectID !== undefined) {
            if (previousProjectID !== event.data.projectID) {
              invalidateSessionListCachesDebounced(queryClient, event.directory, serverId, undefined, previousProjectID)
            }
            invalidateSessionListCachesDebounced(queryClient, event.directory, serverId, undefined, event.data.projectID)
          } else {
            invalidateSessionListCachesDebounced(queryClient, event.directory, serverId)
          }
          break
        }
        case 'session.forked': {
          const state = useSessionStatus.getState()
          const projectID = state.sessionProjects.get(event.data.sessionID) ?? state.sessionProjects.get(event.data.parentID)
          if (projectID !== undefined) {
            state.setSessionProject(event.data.sessionID, projectID)
          }
          invalidateSessionListCachesDebounced(queryClient, event.directory, serverId, undefined, projectID)
          break
        }
        case 'session.renamed':
        case 'session.metadata.updated': {
          const projectID = useSessionStatus.getState().sessionProjects.get(event.data.sessionID)
          invalidateSessionListCachesDebounced(queryClient, event.directory, serverId, undefined, projectID)
          break
        }
        case 'shell.created': {
          const info = event.data.info
          const shellSessionID = z.string().safeParse(info.metadata.sessionID)
          if (
            info.status === 'running' &&
            shellSessionID.success &&
            event.directory
          ) {
            const sessionID = shellSessionID.data
            useSessionStatus.getState().setShellRunning(
              info.id,
              sessionID,
              buildServerDirectoryKey(serverId, event.directory),
            )
            rememberSessionDirectory(sessionID, event.directory, serverId)
            if (!useSessionStatus.getState().parents.has(sessionID)) {
              void resolveSessionAncestry([sessionID], serverId)
            }
          }
          break
        }
        case 'shell.exited': {
          if (event.data.status !== 'running') {
            useSessionStatus.getState().clearShell(event.data.id)
          }
          break
        }
        case 'shell.deleted': {
          useSessionStatus.getState().clearShell(event.data.id)
          break
        }
        case 'credential.updated':
        case 'credential.switched':
        case 'integration.updated':
        case 'provider.updated':
        case 'model.updated':
          invalidateProviderCachesDebounced(queryClient)
          break
        case 'agent.updated':
          invalidateQueryKeysDebounced(queryClient, [['opencode', 'agents']])
          break
        case 'command.updated':
          invalidateQueryKeysDebounced(queryClient, [['opencode', 'commands']])
          break
        case 'skill.updated':
          invalidateQueryKeysDebounced(queryClient, [['opencode', 'skills']])
          break
        case 'config.updated':
          invalidateQueryKeysDebounced(queryClient, [['opencode', 'config'], ['opencode-config']])
          invalidateProviderCachesDebounced(queryClient)
          break
        case 'plugin.updated':
          void invalidateSessionGoalsForLocation(queryClient, serverId, event.directory ?? null)
          break
        case 'project.updated':
        case 'worktree.updated':
          invalidateQueryKeysDebounced(queryClient, [serverScopedKey(['opencode', 'projects'], serverId)])
          break
        case 'ssh.host-key-request':
          setSSHHostKeyRequest(event.properties)
          break
        case 'vcs.branch.updated': {
          if (!isLocalOpenCodeServer(serverId)) break
          const repo = reposRef.current?.find((candidate) => repoMatchesDirectory(candidate, event.directory))
          if (!repo) {
            queryClient.invalidateQueries({ queryKey: ['repo', 'siblings'] })
            break
          }

          const branch = event.data.branch
          if (branch) {
            const updatedRepo = { ...repo, currentBranch: branch, branch }
            queryClient.setQueryData(['repo', repo.id], updatedRepo)
            queryClient.setQueryData<Repo[]>(['repos'], (current) =>
              current?.map((candidate) => candidate.id === repo.id ? updatedRepo : candidate)
            )
          }

          invalidateRepoGitCachesDebounced(queryClient, repo.id)
          break
        }
      }
    }

    const reconciledRemoteServerIds = reconciledRemoteServerIdsRef.current

    const handleStatusChange = (connected: boolean) => {
      if (connected) {
        streamConnectedRef.current = true
        reconciledRemoteServerIdsRef.current.clear()
        initialFetchDoneRef.current = false
        void reconcilePendingActionsForServer(LOCAL_OPENCODE_SERVER_ID)
        fetchInitialSessionStatuses()
        void reconcileRemoteServersOnce(enabledRemoteServersRef.current)
        void syncRunningShells(collectTrackedDirectories())
        invalidateChildSessionCaches(queryClient)
        invalidateQueryKeysDebounced(queryClient, LOCATION_CATALOG_QUERY_KEYS)
        invalidateProviderCachesDebounced(queryClient)
        queryClient.invalidateQueries({ queryKey: [SESSION_GOAL_QUERY_ROOT] })
        startStatusPoll()
      } else {
        streamConnectedRef.current = false
        reconciledRemoteServerIdsRef.current.clear()
        statusSyncVersionRef.current += 1
        invalidateRemoteStatusSyncs()
        stopStatusPoll()
      }
    }

    const handleResync = (subscribedDirectories: string[], serverId?: string) => {
      queryClient.invalidateQueries({ queryKey: [SESSION_GOAL_QUERY_ROOT] })
      invalidateProviderCachesDebounced(queryClient)
      if (serverId && !isLocalOpenCodeServer(serverId)) {
        void reconcileRemoteDirectoryActivity(serverId, subscribedDirectories)
        invalidateSessionListCachesDebounced(queryClient, undefined, serverId)
        invalidateQueryKeysDebounced(
          queryClient,
          LOCATION_CATALOG_QUERY_KEYS.map((key) => serverScopedKey(key, serverId)),
        )
        return
      }
      const directories = [...new Set([...collectTrackedDirectories(), ...subscribedDirectories])]
      void reconcilePendingActionsForServer(LOCAL_OPENCODE_SERVER_ID, subscribedDirectories)
      void fetchInitialSessionStatuses()
      void syncRunningShells(directories)
      invalidateChildSessionCaches(queryClient)
      invalidateQueryKeysDebounced(queryClient, [
        ...LOCATION_CATALOG_QUERY_KEYS,
        OPEN_CODE_MANAGED_CONFIG_QUERY_KEY,
      ])
    }

    const initialDirectories = [...new Set((reposRef.current ?? []).map(r => r.fullPath))]
    const subscription = openCodeEventStream.subscribeGlobalMonitor({
      directories: initialDirectories,
      onEvent: handleSSEMessage,
      onStatusChange: handleStatusChange,
      onHealthChange: handleHealthChange,
      onResync: handleResync,
      onDirectoriesSubscribed: (directories) => {
        void reconcilePendingActionsForDirectories(directories)
        void syncRunningShells(directories)
      },
    })
    subscriptionRef.current = subscription
    
    return () => {
      streamConnectedRef.current = false
      reconciledRemoteServerIds.clear()
      statusSyncVersionRef.current += 1
      invalidateRemoteStatusSyncs()
      stopStatusPoll()
      subscription.dispose()
      subscriptionRef.current = null
    }
  }, [isAuthenticated, addPermission, removePermission, addForm, removeForm, forgetPendingActionsForSession, rememberSessionDirectory, emitExecutionEvent, emitAfterAncestry, fetchInitialSessionStatuses, startStatusPoll, stopStatusPoll, queryClient, handleHealthChange, reconcilePendingActionsForDirectories, reconcilePendingActionsForServer, collectTrackedDirectories, syncRunningShells, resolveSessionAncestry, reconcileRemoteServersOnce, reconcileRemoteDirectoryActivity, invalidateRemoteStatusSyncs])

  useEffect(() => {
    reposRef.current = repos
    const directories = new Set((repos ?? []).map(r => r.fullPath))
    for (const directory of activeSessionDirectoriesKey.split('\n')) {
      if (directory) directories.add(directory)
    }
    for (const key of remoteProjectDirectoriesKey.split('\n')) {
      if (key) directories.add(key)
    }
    subscriptionRef.current?.updateDirectories([...directories])
  }, [repos, activeSessionDirectoriesKey, remoteProjectDirectoriesKey])

  useEffect(() => {
    if (!repos || repos.length === 0) return
    if (initialFetchDoneRef.current) return

    initialFetchDoneRef.current = true
    fetchInitialPendingData()
  }, [repos, fetchInitialPendingData])

  const value: EventContextValue = useMemo(() => ({
    sshHostKey: {
      request: sshHostKeyRequest,
      respond: respondToSSHHostKey,
    },
    permissions: {
      items: allPermissions,
      current: currentPermission,
      pendingCount: allPermissions.length,
      pendingSessionIDs: pendingPermissionSessionIDs,
      viewedSessionId,
      currentDirectory: currentPermissionDirectory,
      currentIsFromDifferentSession,
      respond: replyToPermission,
      dismiss: removePermission,
      getForToolCall: getPermissionForToolCall,
      hasForSession: hasPermissionsForSession,
      showDialog: showPermissionDialog,
      setShowDialog: setShowPermissionDialog,
      navigateToCurrent: navigateToCurrentPermission,
      syncForSession: syncPermissionsForSession,
    },
    forms: {
      items: allForms,
      current: currentForm,
      pendingCount: allForms.length,
      pendingSessionIDs: pendingFormSessionIDs,
      reply: replyToForm,
      cancel: cancelPendingForm,
      dismiss: removeForm,
      getForSession: getFormForSession,
      hasForSession: hasFormsForSession,
      navigateToCurrent: navigateToCurrentForm,
      syncForSession: syncFormsForSession,
      forgetPendingActionsForSession,
    },
    sseHealth,
    getRepoIdForSession,
    navigateToSession,
    getSessionDirectory: findSessionDirectory,
    subscribeExecutionEvents,
  }), [
    sshHostKeyRequest,
    respondToSSHHostKey,
    currentPermission,
    allPermissions,
    pendingPermissionSessionIDs,
    viewedSessionId,
    currentPermissionDirectory,
    currentIsFromDifferentSession,
    replyToPermission,
    removePermission,
    hasPermissionsForSession,
    getPermissionForToolCall,
    showPermissionDialog,
    navigateToCurrentPermission,
    syncPermissionsForSession,
    currentForm,
    allForms,
    pendingFormSessionIDs,
    replyToForm,
    cancelPendingForm,
    removeForm,
    getFormForSession,
    hasFormsForSession,
    navigateToCurrentForm,
    syncFormsForSession,
    forgetPendingActionsForSession,
    sseHealth,
    getRepoIdForSession,
    navigateToSession,
    findSessionDirectory,
    subscribeExecutionEvents,
  ])

  return <EventContext.Provider value={value}>{children}</EventContext.Provider>
}
