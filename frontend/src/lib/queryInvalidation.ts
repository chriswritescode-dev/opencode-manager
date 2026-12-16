import type { QueryClient } from '@tanstack/react-query'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { JsonObject } from '@opencode-manager/shared/utils'
import { z } from 'zod'
import { serverScopedKey } from '@/lib/serverScope'
import type { GitStatusResponse } from '@/types/git'

export const OPEN_CODE_MANAGED_CONFIG_QUERY_KEY = ['opencode-config', 'managed'] as const

export function sessionTranscriptQueryKey(sessionID: string | null | undefined) {
  return ['opencode', 'transcript', sessionID]
}

export function shellsQueryKey(directory: string | null | undefined) {
  return ['opencode', 'shells', directory]
}

export function invalidateShellCaches(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: ['opencode', 'shells'] })
}

export function vcsInfoQueryKey(
  directory: string | null | undefined,
  serverId: string = LOCAL_OPENCODE_SERVER_ID,
) {
  return [...serverScopedKey(['opencode', 'vcs', directory ?? ''], serverId), 'info']
}

export function invalidateVcsInfoCache(
  queryClient: QueryClient,
  directory: string | null | undefined,
  serverId: string = LOCAL_OPENCODE_SERVER_ID,
) {
  if (!directory) return
  queryClient.invalidateQueries({ queryKey: vcsInfoQueryKey(directory, serverId), exact: true })
}

export function childSessionReconciliationQueryKey(sessionID: string | null | undefined) {
  return ['opencode', 'session-reconcile', sessionID]
}

export function invalidateChildSessionCaches(queryClient: QueryClient, sessionIDs?: string[]) {
  if (sessionIDs) {
    for (const sessionID of sessionIDs) {
      queryClient.invalidateQueries({ queryKey: childSessionReconciliationQueryKey(sessionID) })
    }
    return
  }
  queryClient.invalidateQueries({ queryKey: ['opencode', 'session-reconcile'] })
}

export function invalidateProviderCaches(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: ['provider-auth-methods'] })
  queryClient.invalidateQueries({ queryKey: ['provider-integrations'] })
  queryClient.invalidateQueries({ queryKey: ['opencode', 'providers'] })
}

interface ConfigInvalidationOptions {
  skipOpenCodeConfig?: boolean
}

export function invalidateConfigCaches(
  queryClient: QueryClient,
  options: ConfigInvalidationOptions = {},
) {
  queryClient.invalidateQueries({ queryKey: ['opencode', 'config'] })
  queryClient.invalidateQueries({ queryKey: ['opencode', 'agents'] })
  queryClient.invalidateQueries({ queryKey: ['opencode', 'commands'] })
  if (!options.skipOpenCodeConfig) {
    queryClient.invalidateQueries({ queryKey: ['opencode-config'] })
  }
  queryClient.invalidateQueries({ queryKey: ['health'] })
  queryClient.invalidateQueries({ queryKey: ['mcp-status'] })
  queryClient.invalidateQueries({ queryKey: ['managed-skills'] })
  queryClient.invalidateQueries({ queryKey: ['opencode-directory-files'] })
  invalidateProviderCaches(queryClient)
}

export function refreshOpenCodeServerCaches(queryClient: QueryClient, version?: string) {
  if (version) {
    queryClient.setQueryData<JsonObject>(['health'], (oldData) => (
      oldData ? { ...oldData, opencodeVersion: version } : oldData
    ))
    queryClient.setQueryData<JsonObject>(['opencode-versions'], (oldData) => (
      oldData ? { ...oldData, currentVersion: version } : oldData
    ))
  }
  invalidateConfigCaches(queryClient)
  queryClient.invalidateQueries({ queryKey: ['opencode-versions'] })
}

export function invalidateSkillCaches(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: ['settings', 'skills'] })
  queryClient.invalidateQueries({ queryKey: ['managed-skills'] })
  queryClient.invalidateQueries({ queryKey: ['health'] })
}

export function invalidateSettingsCaches(queryClient: QueryClient, userId = 'default') {
  queryClient.invalidateQueries({ queryKey: ['settings', userId] })
  invalidateConfigCaches(queryClient)
}

export function invalidateRepoListCaches(queryClient: QueryClient) {
  queryClient.invalidateQueries({ queryKey: ['repos'] })
  queryClient.invalidateQueries({ queryKey: ['reposGitStatus'] })
}

interface RepoGitInvalidationOptions {
  invalidateStatus?: boolean
  invalidateRepoMeta?: boolean
  invalidateStashes?: boolean
  invalidateRepoListStatus?: boolean
}

export function invalidateRepoGitCaches(
  queryClient: QueryClient,
  repoId?: number | null,
  options: RepoGitInvalidationOptions = {},
) {
  if (options.invalidateStashes) {
    queryClient.invalidateQueries({ queryKey: ['gitStashes'] })
  }

  if (!repoId) {
    invalidateRepoListCaches(queryClient)
    queryClient.invalidateQueries({ queryKey: ['repo'] })
    queryClient.invalidateQueries({ queryKey: ['branches'] })
    queryClient.invalidateQueries({ queryKey: ['gitStatus'] })
    queryClient.invalidateQueries({ queryKey: ['gitLog'] })
    queryClient.invalidateQueries({ queryKey: ['fileDiff'] })
    return
  }

  if (options.invalidateRepoMeta ?? true) {
    queryClient.invalidateQueries({ queryKey: ['repos'] })
    queryClient.invalidateQueries({ queryKey: ['repo', repoId] })
    queryClient.invalidateQueries({ queryKey: ['repo', 'siblings'] })
    queryClient.invalidateQueries({ queryKey: ['branches', repoId] })
  }
  if (options.invalidateStatus ?? true) {
    queryClient.invalidateQueries({ queryKey: ['gitStatus', repoId] })
  }
  if (options.invalidateRepoListStatus) {
    invalidateReposGitStatusCacheForRepo(queryClient, repoId)
  }
  queryClient.invalidateQueries({ queryKey: ['gitLog', repoId] })
  queryClient.invalidateQueries({ queryKey: ['fileDiff', repoId] })
}

function reposGitStatusQueryIncludesRepo(queryKey: readonly unknown[], repoId: number) {
  const repoIds = queryKey[1]
  return queryKey[0] === 'reposGitStatus' && Array.isArray(repoIds) && repoIds.includes(repoId)
}

export function invalidateReposGitStatusCacheForRepo(queryClient: QueryClient, repoId: number) {
  queryClient.invalidateQueries({
    queryKey: ['reposGitStatus'],
    predicate: (query) => reposGitStatusQueryIncludesRepo(query.queryKey, repoId),
  })
}

export function setRepoGitStatusCaches(queryClient: QueryClient, repoId: number, data: GitStatusResponse) {
  queryClient.setQueryData(['gitStatus', repoId], data)
  queryClient.setQueriesData<Map<number, GitStatusResponse>>(
    {
      queryKey: ['reposGitStatus'],
      predicate: (query) => reposGitStatusQueryIncludesRepo(query.queryKey, repoId),
    },
    (oldData) => {
      if (!oldData) return oldData
      const updated = new Map(oldData)
      updated.set(repoId, data)
      return updated
    },
  )
}

const repoGitInvalidationTimers = new WeakMap<QueryClient, Map<number, ReturnType<typeof setTimeout>>>()

export function invalidateRepoGitCachesDebounced(queryClient: QueryClient, repoId: number, delayMs = 200) {
  const existingTimers = repoGitInvalidationTimers.get(queryClient)
  const timers = existingTimers ?? new Map<number, ReturnType<typeof setTimeout>>()
  if (!existingTimers) {
    repoGitInvalidationTimers.set(queryClient, timers)
  }
  const existing = timers.get(repoId)
  if (existing) clearTimeout(existing)
  timers.set(
    repoId,
    setTimeout(() => {
      timers.delete(repoId)
      invalidateRepoGitCaches(queryClient, repoId, { invalidateRepoListStatus: true })
    }, delayMs),
  )
}

export function invalidateSessionCaches(queryClient: QueryClient) {
  queryClient.invalidateQueries({
    predicate: (query) =>
      query.queryKey[0] === 'opencode' &&
      (query.queryKey[1] === 'sessions' ||
        query.queryKey[1] === 'session' ||
        query.queryKey[1] === 'transcript'),
  })
}

export const ACTIVE_WORK_SESSIONS_QUERY_ROOT = 'active-work-sessions'

const SESSION_LIST_QUERY_GROUPS = new Set(['sessions', ACTIVE_WORK_SESSIONS_QUERY_ROOT])

export function activeWorkSessionsQueryKey(serverId: string): readonly unknown[] {
  return ['opencode', ACTIVE_WORK_SESSIONS_QUERY_ROOT, serverId]
}

export function invalidateSessionListCaches(queryClient: QueryClient) {
  queryClient.invalidateQueries({
    predicate: (query) =>
      query.queryKey[0] === 'opencode' && SESSION_LIST_QUERY_GROUPS.has(String(query.queryKey[1])),
  })
}

export function sessionListQueryServerId(queryKey: readonly unknown[]): string {
  if (queryKey[1] === ACTIVE_WORK_SESSIONS_QUERY_ROOT) return String(queryKey[2])
  const serverId = z.string().safeParse(queryKey[4])
  return serverId.success ? serverId.data : LOCAL_OPENCODE_SERVER_ID
}

interface SessionListInvalidationState {
  timer: ReturnType<typeof setTimeout> | null
  directories: Set<string>
  projectIds: Set<string>
  invalidateAll: boolean
  invalidateAllProjects: boolean
}

const sessionListInvalidationStates = new WeakMap<QueryClient, Map<string, SessionListInvalidationState>>()

const sessionListKeyOptionsSchema = z.object({
  allDirectories: z.boolean().optional(),
  project: z.string().optional(),
})

function sessionListQueryMatchesDirectories(
  queryKey: readonly unknown[],
  state: SessionListInvalidationState,
  serverId: string,
) {
  if (queryKey[0] !== 'opencode') return false
  if (!SESSION_LIST_QUERY_GROUPS.has(String(queryKey[1]))) return false
  if (sessionListQueryServerId(queryKey) !== serverId) return false
  if (queryKey[1] === ACTIVE_WORK_SESSIONS_QUERY_ROOT) return true
  const options = sessionListKeyOptionsSchema.safeParse(queryKey[3])
  if (options.success && options.data.allDirectories) return true
  if (options.success && options.data.project) {
    if (state.invalidateAllProjects || state.projectIds.has(options.data.project)) return true
  }
  const directoryKey = z.string().safeParse(queryKey[2])
  if (!directoryKey.success) return false
  return directoryKey.data.split('|').some((directory) => state.directories.has(directory))
}

function flushSessionListInvalidation(
  queryClient: QueryClient,
  state: SessionListInvalidationState,
  serverId: string,
) {
  if (state.invalidateAll) {
    queryClient.invalidateQueries({
      predicate: (query) =>
        query.queryKey[0] === 'opencode' &&
        SESSION_LIST_QUERY_GROUPS.has(String(query.queryKey[1])) &&
        sessionListQueryServerId(query.queryKey) === serverId,
    })
    return
  }
  queryClient.invalidateQueries({
    predicate: (query) => sessionListQueryMatchesDirectories(query.queryKey, state, serverId),
  })
}

export function invalidateSessionListCachesDebounced(
  queryClient: QueryClient,
  directory?: string,
  serverId: string = LOCAL_OPENCODE_SERVER_ID,
  delayMs = 200,
  projectId?: string,
) {
  const states = sessionListInvalidationStates.get(queryClient) ?? new Map<string, SessionListInvalidationState>()
  const state = states.get(serverId) ?? {
    timer: null,
    directories: new Set<string>(),
    projectIds: new Set<string>(),
    invalidateAll: false,
    invalidateAllProjects: false,
  }
  if (state.timer) clearTimeout(state.timer)
  if (projectId) {
    state.projectIds.add(projectId)
  }
  if (directory) {
    state.directories.add(directory)
    if (!projectId) state.invalidateAllProjects = true
  } else if (!projectId) {
    state.invalidateAll = true
  }
  states.set(serverId, state)
  sessionListInvalidationStates.set(queryClient, states)
  state.timer = setTimeout(() => {
    states.delete(serverId)
    flushSessionListInvalidation(queryClient, state, serverId)
  }, delayMs)
}

const queryKeysInvalidationTimers = new WeakMap<QueryClient, Map<string, ReturnType<typeof setTimeout>>>()

export function invalidateQueryKeysDebounced(
  queryClient: QueryClient,
  queryKeys: readonly (readonly unknown[])[],
  delayMs = 200,
) {
  const existingTimers = queryKeysInvalidationTimers.get(queryClient)
  const timers = existingTimers ?? new Map<string, ReturnType<typeof setTimeout>>()
  if (!existingTimers) {
    queryKeysInvalidationTimers.set(queryClient, timers)
  }

  const timerKey = JSON.stringify(queryKeys)
  const existing = timers.get(timerKey)
  if (existing) clearTimeout(existing)
  timers.set(
    timerKey,
    setTimeout(() => {
      timers.delete(timerKey)
      for (const queryKey of queryKeys) {
        queryClient.invalidateQueries({ queryKey: [...queryKey] })
      }
    }, delayMs),
  )
}

const providerInvalidationTimers = new WeakMap<QueryClient, ReturnType<typeof setTimeout>>()

export function invalidateProviderCachesDebounced(queryClient: QueryClient, delayMs = 200) {
  const existing = providerInvalidationTimers.get(queryClient)
  if (existing) clearTimeout(existing)
  providerInvalidationTimers.set(
    queryClient,
    setTimeout(() => {
      providerInvalidationTimers.delete(queryClient)
      invalidateProviderCaches(queryClient)
    }, delayMs),
  )
}
