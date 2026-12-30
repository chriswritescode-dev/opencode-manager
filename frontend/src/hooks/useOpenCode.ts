import { useQuery, useMutation, useQueryClient, useInfiniteQuery, type InfiniteData } from "@tanstack/react-query";
import { z } from "zod";
import { useMemo, useRef, useEffect, useCallback } from "react";
import {
  createSession,
  deleteSession,
  getSession,
  listSessionPage,
  renameSession,
  setSessionArchived,
  activateSkill,
  interruptSession,
  backgroundSession,
  listAgents,
  listSkills,
  runShell,
  sendPrompt,
  cancelSessionInboxItem,
  steerSessionInboxItem,
  switchSessionAgent,
  switchSessionModel,
  type PromptAgentInput,
  type PromptFileInput,
  type PromptSkillInput,
} from "../api/opencode";
import { FetchError } from "../api/fetchWrapper";
import { LOCAL_OPENCODE_SERVER_ID } from "@opencode-manager/shared/schemas";
import { useOpenCodeServerId } from "@/contexts/opencode-server-context";
import { serverScopedKey } from "@/lib/serverScope";
import type { ModelRef, SessionInfo } from "@opencode-manager/shared/opencode";
import { isSameModelRef } from "@opencode-manager/shared/opencode";
import { parseNetworkError, isGatewayTimeout } from "../lib/opencode-errors";
import { showToast } from "../lib/toast";
import { useSendErrorStore } from "../stores/sendErrorStore";
import { useSessionStatus, useChildLifecycleForSession } from "../stores/sessionStatusStore";
import { isRunningLifecycle } from "../lib/backgroundWork";
import { childSessionReconciliationQueryKey, invalidateSessionListCaches, sessionListQueryServerId, sessionTranscriptQueryKey } from "../lib/queryInvalidation";
import { PERSISTED_CACHE_MAX_AGE_MS } from "../lib/queryPersistence";
import { buildPinnedSessionKeys, buildSessionKey } from "../lib/sessionKey";
import { toggleSessionPin } from "../api/sessionPins";
import { SESSION_PINS_QUERY_KEY } from "./useSessionPins";
import { admitInboxItem, retractInboxItem, updateInboxItemDelivery, type TranscriptCache } from "../lib/session-projection";
import type { SessionPin } from "@opencode-manager/shared/schemas";

const sessionListKeyOptionsSchema = z.object({ project: z.string().optional() })

const SESSION_LIST_PAGE_SIZE = 25

const EMPTY_SESSIONS: SessionInfo[] = []

interface UseSessionsAcrossDirectoriesOptions {
  search?: string
  limit?: number
  keepPreviousResults?: boolean
  allDirectories?: boolean
  project?: { id: string; subpath?: string }
  includeChildren?: boolean
  archived?: boolean
  serverId?: string
}

type SessionDirectoryCursors = Record<string, string>

type SessionListPageParam =
  | { mode: 'directories'; cursors: SessionDirectoryCursors }
  | { mode: 'all'; cursor: string }

interface SessionListPage {
  items: SessionInfo[]
  nextParam?: SessionListPageParam
}

export const useSessionsAcrossDirectories = (
  directories: string[],
  options?: UseSessionsAcrossDirectoriesOptions,
) => {
  const routeServerId = useOpenCodeServerId();
  const serverId = options?.serverId ?? routeServerId;
  const uniqueDirectories = useMemo(
    () => Array.from(new Set(directories.filter(Boolean))),
    [directories],
  );
  const normalizedSearch = options?.search?.trim() || undefined;
  const limit = options?.limit ?? SESSION_LIST_PAGE_SIZE;
  const keepPreviousResults = options?.keepPreviousResults ?? false;
  const allDirectories = options?.allDirectories ?? false;
  const projectId = options?.project?.id;
  const projectSubpath = options?.project?.subpath;
  const projectScoped = !allDirectories && projectId !== undefined;
  const singleCursor = allDirectories || projectScoped;
  const includeChildren = options?.includeChildren ?? false;
  const archived = options?.archived;
  const persistedGcTime = normalizedSearch === undefined ? PERSISTED_CACHE_MAX_AGE_MS : undefined;
  const directoryKey = uniqueDirectories.join('|');
  const childSessionsParam = includeChildren ? {} : { parentID: null };
  const isQueryEnabled = uniqueDirectories.length > 0 || allDirectories || projectScoped;

  const query = useInfiniteQuery<
    SessionListPage,
    Error,
    InfiniteData<SessionListPage, SessionListPageParam | undefined>,
    readonly unknown[],
    SessionListPageParam | undefined
  >({
    queryKey: serverScopedKey([
      'opencode',
      'sessions',
      directoryKey,
      { search: normalizedSearch, limit, allDirectories, project: projectId, subpath: projectSubpath, includeChildren, archived },
    ], serverId),
    queryFn: async ({ pageParam }) => {
      if (singleCursor) {
        const cursor = pageParam?.mode === 'all' ? pageParam.cursor : undefined;
        const page = await listSessionPage(
          cursor === undefined
            ? {
                limit,
                order: 'desc',
                search: normalizedSearch,
                project: projectScoped ? projectId : undefined,
                subpath: projectScoped ? projectSubpath : undefined,
                archived,
                ...childSessionsParam,
              }
            : { cursor, ...childSessionsParam },
          serverId,
        );
        return {
          items: page.items,
          nextParam: page.nextCursor ? { mode: 'all', cursor: page.nextCursor } : undefined,
        };
      }

      if (!pageParam || pageParam.mode !== 'directories') {
        const pages = await Promise.all(
          uniqueDirectories.map((directory) =>
            listSessionPage(
              {
                directory,
                limit,
                order: 'desc',
                search: normalizedSearch,
                archived,
                ...childSessionsParam,
              },
              serverId,
            ),
          ),
        );
        const cursors: SessionDirectoryCursors = {};
        const items: SessionInfo[] = [];
        for (let i = 0; i < pages.length; i++) {
          items.push(...pages[i].items);
          if (pages[i].nextCursor) {
            cursors[uniqueDirectories[i]] = pages[i].nextCursor!;
          }
        }
        return {
          items,
          nextParam: Object.keys(cursors).length > 0 ? { mode: 'directories', cursors } : undefined,
        };
      }

      const entries = Object.entries(pageParam.cursors);
      const pages = await Promise.all(
        entries.map(([directory, cursor]) =>
          listSessionPage({ directory, cursor, ...childSessionsParam }, serverId),
        ),
      );
      const cursors: SessionDirectoryCursors = {};
      const items: SessionInfo[] = [];
      for (let i = 0; i < pages.length; i++) {
        items.push(...pages[i].items);
        if (pages[i].nextCursor) {
          cursors[entries[i][0]] = pages[i].nextCursor!;
        }
      }
      return {
        items,
        nextParam: Object.keys(cursors).length > 0 ? { mode: 'directories', cursors } : undefined,
      };
    },
    initialPageParam: undefined,
    placeholderData: keepPreviousResults
      ? (previousData, previousQuery) => {
          if (!previousQuery) return undefined
          const sameDirectory = previousQuery.queryKey[2] === directoryKey
          const previousKeyOptions = sessionListKeyOptionsSchema.safeParse(previousQuery.queryKey[3])
          const previousProject = previousKeyOptions.success ? previousKeyOptions.data.project : undefined
          return sameDirectory && previousProject === projectId ? previousData : undefined
        }
      : undefined,
    getNextPageParam: (lastPage) => lastPage.nextParam,
    enabled: isQueryEnabled,
    staleTime: 10000,
    gcTime: persistedGcTime,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });

  const data = useMemo(
    () => query.data?.pages.flatMap((page) => page.items) ?? EMPTY_SESSIONS,
    [query.data],
  );

  return {
    data,
    isLoading: query.isLoading,
    isPending: query.isPending && isQueryEnabled,
    isPlaceholderData: query.isPlaceholderData,
    isError: query.isError,
    fetchNextPage: query.fetchNextPage,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    isFetchNextPageError: query.isFetchNextPageError,
    error: query.error,
  };
};

const sessionQueryKey = (sessionID: string | undefined, directory?: string) =>
  ["opencode", "session", sessionID, directory] as const;

export const sessionQueryOptions = (
  sessionID: string | undefined,
  directory?: string,
  serverId: string = LOCAL_OPENCODE_SERVER_ID,
) => ({
  queryKey: serverScopedKey(sessionQueryKey(sessionID, directory), serverId),
  queryFn: () => getSession(sessionID!, serverId),
  enabled: !!sessionID,
  refetchOnWindowFocus: true,
  refetchOnReconnect: true,
  staleTime: 15000,
  retry: (failureCount: number, cause: unknown) =>
    !(cause instanceof FetchError && (cause.statusCode === 400 || cause.statusCode === 404))
    && failureCount < 3,
});

export const useSession = (sessionID: string | undefined, directory?: string) => {
  const serverId = useOpenCodeServerId();
  return useQuery(sessionQueryOptions(sessionID, directory, serverId));
};

export const useChildSessionReconciliation = (sessionID: string | undefined) => {
  const serverId = useOpenCodeServerId()
  const lifecycle = useChildLifecycleForSession(sessionID)
  useQuery({
    queryKey: serverScopedKey(childSessionReconciliationQueryKey(sessionID), serverId),
    queryFn: async () => {
      const token = useSessionStatus.getState().beginStatusSnapshot();
      try {
        const session = await getSession(sessionID!, serverId);
        useSessionStatus.getState().applySessionSnapshot(sessionID!, session, token);
        return session;
      } finally {
        useSessionStatus.getState().endStatusSnapshot(token);
      }
    },
    enabled: !!sessionID && isRunningLifecycle(lifecycle),
    staleTime: 5_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
};

export const useCreateSession = (
  directory?: string,
  onSuccess?: (session: { id: string }) => void,
  serverIdOverride?: string,
) => {
  const routeServerId = useOpenCodeServerId();
  const serverId = serverIdOverride ?? routeServerId;
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (data: {
      title?: string;
      agent?: string;
      model?: string;
      directory?: string;
    }) => {
      const targetDirectory = data.directory ?? directory;
      if (!targetDirectory) {
        throw new Error('A directory is required to create a session');
      }
      return createSession({ ...data, directory: targetDirectory }, serverId);
    },
    onSuccess: (session) => {
      invalidateSessionListCaches(queryClient);
      onSuccess?.(session);
    },
    onError: (error) => {
      const parsed = parseNetworkError(error);
      showToast.error(parsed.title, {
        description: parsed.message,
        duration: 5000,
      });
    },
  });
};

export type DeleteSessionTarget = string | { id: string; directory?: string };

const isSessionTargetId = (target: DeleteSessionTarget): target is string =>
  z.string().safeParse(target).success;

const getDeleteSessionTargetId = (target: DeleteSessionTarget) =>
  isSessionTargetId(target) ? target : target.id;

const getDeleteSessionTargetDirectory = (target: DeleteSessionTarget, fallbackDirectory?: string) =>
  isSessionTargetId(target) ? fallbackDirectory : target.directory ?? fallbackDirectory;

const getDeleteSessionTargetKey = (target: DeleteSessionTarget, fallbackDirectory?: string) =>
  buildSessionKey(getDeleteSessionTargetDirectory(target, fallbackDirectory), getDeleteSessionTargetId(target));

export const useDeleteSession = (directory?: string | string[], serverIdOverride?: string) => {
  const routeServerId = useOpenCodeServerId();
  const serverId = serverIdOverride ?? routeServerId;
  const queryClient = useQueryClient();
  const directories = useMemo(
    () => (Array.isArray(directory) ? directory : directory ? [directory] : []),
    [directory],
  );
  const primaryDirectory = directories[0];

  return useMutation({
    mutationFn: async (sessionIDs: DeleteSessionTarget | DeleteSessionTarget[]) => {
      const targets = Array.from(
        new Map(
          (Array.isArray(sessionIDs) ? sessionIDs : [sessionIDs]).map((target) => [
            getDeleteSessionTargetKey(target, primaryDirectory),
            target,
          ]),
        ).values(),
      )

      const results: PromiseSettledResult<void>[] = []
      for (const target of targets) {
        try {
          await deleteSession(getDeleteSessionTargetId(target), serverId)
          results.push({ status: 'fulfilled', value: undefined })
        } catch (reason) {
          results.push({ status: 'rejected', reason })
        }
      }
      const failures = results.filter(result => result.status === 'rejected')

      if (failures.length > 0) {
        throw new Error(`Failed to delete ${failures.length} session(s)`)
      }

      return { deleted: targets.length, results }
    },
    onSuccess: ({ deleted }, variables) => {
      removeDeletedSessionsFromListCaches(queryClient, variables, serverId);
      cleanupSessionPins(queryClient, variables, primaryDirectory, serverId);
      showToast.success(deleted === 1 ? 'Session deleted' : `${deleted} sessions deleted`);
    },
    onError: (_error, variables) => {
      invalidateSessionListCaches(queryClient);
      cleanupSessionPins(queryClient, variables, primaryDirectory, serverId);
      showToast.error('Failed to delete sessions');
    },
  });
};

const removeDeletedSessionsFromListCaches = (
  queryClient: ReturnType<typeof useQueryClient>,
  variables: DeleteSessionTarget | DeleteSessionTarget[],
  serverId: string,
) => {
  const deletedIDs = new Set(
    (Array.isArray(variables) ? variables : [variables]).map(getDeleteSessionTargetId),
  );
  if (deletedIDs.size === 0) return;
  queryClient.setQueriesData<InfiniteData<SessionListPage, SessionListPageParam | undefined>>(
    {
      predicate: (query) =>
        query.queryKey[0] === 'opencode' &&
        query.queryKey[1] === 'sessions' &&
        sessionListQueryServerId(query.queryKey) === serverId,
    },
    (current) => {
      if (!current) return current;
      let changed = false;
      const pages = current.pages.map((page) => {
        const items = page.items.filter((item) => !deletedIDs.has(item.id));
        if (items.length === page.items.length) return page;
        changed = true;
        return { ...page, items };
      });
      return changed ? { ...current, pages } : current;
    },
  );
};

const cleanupSessionPins = (
  queryClient: ReturnType<typeof useQueryClient>,
  variables: DeleteSessionTarget | DeleteSessionTarget[],
  primaryDirectory: string | undefined,
  serverId: string,
) => {
  const pins = queryClient.getQueryData<SessionPin[]>(SESSION_PINS_QUERY_KEY) ?? [];
  if (pins.length === 0) return;
  const pinnedKeys = buildPinnedSessionKeys(pins, serverId);
  const targets = (Array.isArray(variables) ? variables : [variables])
    .map((target) => ({
      sessionId: getDeleteSessionTargetId(target),
      directory: getDeleteSessionTargetDirectory(target, primaryDirectory) ?? '',
    }))
    .filter((target) => pinnedKeys.has(buildSessionKey(target.directory, target.sessionId)));
  if (targets.length === 0) return;
  void Promise.allSettled(
    targets.map((target) => toggleSessionPin({ ...target, serverId, pinned: false })),
  ).then(() => {
    void queryClient.invalidateQueries({ queryKey: SESSION_PINS_QUERY_KEY });
  });
};

export const useUpdateSession = (directory?: string) => {
  const serverId = useOpenCodeServerId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ sessionID, title }: { sessionID: string; title: string }) => {
      return renameSession(sessionID, title, serverId);
    },
    onSuccess: (_, variables) => {
      const { sessionID } = variables;
      queryClient.invalidateQueries({ queryKey: serverScopedKey(sessionQueryKey(sessionID, directory), serverId) });
      invalidateSessionListCaches(queryClient);
    },
  });
};

export const useSetSessionArchived = (serverIdOverride?: string) => {
  const routeServerId = useOpenCodeServerId();
  const serverId = serverIdOverride ?? routeServerId;
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ sessionID, archived }: { sessionID: string; archived: boolean; directory?: string }) => {
      return setSessionArchived(sessionID, archived, serverId);
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: serverScopedKey(sessionQueryKey(variables.sessionID, variables.directory), serverId),
      });
      invalidateSessionListCaches(queryClient);
    },
  });
};

const patchCachedSessionSelection = (
  queryClient: ReturnType<typeof useQueryClient>,
  sessionID: string,
  directory: string | undefined,
  patch: Partial<Pick<SessionInfo, 'model' | 'agent'>>,
  serverId?: string,
) => {
  queryClient.setQueryData<SessionInfo>(serverScopedKey(sessionQueryKey(sessionID, directory), serverId), (current) =>
    current ? { ...current, ...patch } : current,
  );
};

export const useSyncSessionSelection = (directory?: string, serverIdOverride?: string) => {
  const routeServerId = useOpenCodeServerId();
  const serverId = serverIdOverride ?? routeServerId;
  const queryClient = useQueryClient();

  return useCallback(
    async ({
      sessionID,
      model,
      agent,
    }: {
      sessionID: string;
      model?: ModelRef;
      agent?: string;
    }) => {
      const session = queryClient.getQueryData<SessionInfo>(
        serverScopedKey(sessionQueryKey(sessionID, directory), serverId),
      );

      let agentChanged = false;
      if (agent && agent !== session?.agent) {
        await switchSessionAgent(sessionID, agent, serverId);
        patchCachedSessionSelection(queryClient, sessionID, directory, { agent }, serverId);
        agentChanged = true;
      }

      if (model && (agentChanged || !isSameModelRef(model, session?.model))) {
        await switchSessionModel(sessionID, model, serverId);
        patchCachedSessionSelection(queryClient, sessionID, directory, { model }, serverId);
      }
    },
    [queryClient, directory, serverId],
  );
};

export const useSendPrompt = (directory?: string, serverIdOverride?: string) => {
  const routeServerId = useOpenCodeServerId();
  const serverId = serverIdOverride ?? routeServerId;
  const queryClient = useQueryClient();
  const syncSelection = useSyncSessionSelection(directory, serverIdOverride);

  return useMutation({
    mutationFn: async ({
      sessionID,
      text,
      files,
      agents,
      skills,
      model,
      agent,
      delivery,
    }: {
      sessionID: string;
      text: string;
      files?: PromptFileInput[];
      agents?: PromptAgentInput[];
      skills?: PromptSkillInput[];
      model?: ModelRef;
      agent?: string;
      delivery?: 'steer' | 'queue';
    }) => {
      useSessionStatus.getState().setOptimisticActive(sessionID);

      await syncSelection({ sessionID, model, agent });

      const inbox = await sendPrompt({ sessionID, text, files, agents, skills, delivery }, serverId);

      queryClient.setQueryData<TranscriptCache>(
        serverScopedKey(sessionTranscriptQueryKey(sessionID), serverId),
        (current) => {
          if (!current) return current;
          if (current.transcript.messages.some((message) => message.id === inbox.id)) {
            return current;
          }
          const transcript = admitInboxItem(current.transcript, inbox);
          return transcript === current.transcript ? current : { ...current, transcript };
        },
      );

      return inbox;
    },
    onError: (error, variables) => {
      const { sessionID, text } = variables;

      if (isGatewayTimeout(error)) {
        return;
      }

      useSessionStatus.getState().clearStatus(sessionID);

      const parsed = parseNetworkError(error);
      useSendErrorStore.getState().setError({
        sessionID,
        title: parsed.title,
        message: parsed.message,
        detail: error instanceof FetchError ? error.detail : undefined,
        failedPrompt: text || undefined,
        kind: 'network',
      });
    },
    onSuccess: (_inbox, variables) => {
      useSendErrorStore.getState().clearError(variables.sessionID);
    },
  });
};

export const useSteerInboxItem = (serverIdOverride?: string) => {
  const routeServerId = useOpenCodeServerId();
  const serverId = serverIdOverride ?? routeServerId;
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ sessionID, inboxID }: { sessionID: string; inboxID: string }) =>
      steerSessionInboxItem(sessionID, inboxID, serverId),
    onSuccess: (_data, variables) => {
      const { sessionID, inboxID } = variables;
      queryClient.setQueryData<TranscriptCache>(
        serverScopedKey(sessionTranscriptQueryKey(sessionID), serverId),
        (current) => {
          if (!current) return current;
          const transcript = updateInboxItemDelivery(current.transcript, inboxID, 'steer');
          return transcript === current.transcript ? current : { ...current, transcript };
        },
      );
      useSessionStatus.getState().setOptimisticActive(sessionID);
    },
    onError: (error) => {
      showToast.error(error instanceof Error ? error.message : "Failed to steer queued message");
    },
  });
};

export const useCancelInboxItem = (serverIdOverride?: string) => {
  const routeServerId = useOpenCodeServerId();
  const serverId = serverIdOverride ?? routeServerId;
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ sessionID, inboxID }: { sessionID: string; inboxID: string }) =>
      cancelSessionInboxItem(sessionID, inboxID, serverId),
    onSuccess: (_data, variables) => {
      const { sessionID, inboxID } = variables;
      queryClient.setQueryData<TranscriptCache>(
        serverScopedKey(sessionTranscriptQueryKey(sessionID), serverId),
        (current) => {
          if (!current) return current;
          const transcript = retractInboxItem(current.transcript, inboxID);
          return transcript === current.transcript ? current : { ...current, transcript };
        },
      );
    },
    onError: (error) => {
      showToast.error(error instanceof Error ? error.message : "Failed to cancel queued message");
    },
  });
};

export const useBackgroundSession = () => {
  const serverId = useOpenCodeServerId();
  return useMutation({
    mutationFn: (sessionID: string) => backgroundSession(sessionID, serverId),
    onError: (error) => {
      showToast.error(error instanceof Error ? error.message : "Failed to move work to the background");
    },
  });
};

const ABORT_RETRY_INTERVAL_MS = 3000;
const MAX_ABORT_RETRIES = 10;

export const useInterruptSession = () => {
  const serverId = useOpenCodeServerId();
  const retryIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const retryCountRef = useRef(0);

  const stopRetrying = useCallback(() => {
    if (retryIntervalRef.current) {
      clearInterval(retryIntervalRef.current);
      retryIntervalRef.current = null;
    }
    retryCountRef.current = 0;
  }, []);

  useEffect(() => {
    return () => stopRetrying();
  }, [stopRetrying]);

  const mutation = useMutation({
    mutationFn: async (targetSessionID: string) => {
      stopRetrying();

      const attemptAbort = async () => {
        try {
          await interruptSession(targetSessionID, serverId);
          stopRetrying();
        } catch {
        }
      };

      attemptAbort();

      retryIntervalRef.current = setInterval(() => {
        retryCountRef.current++;

        if (retryCountRef.current >= MAX_ABORT_RETRIES) {
          stopRetrying();
          return;
        }

        if (useSessionStatus.getState().getStatus(targetSessionID).type === 'idle') {
          stopRetrying();
          return;
        }

        attemptAbort();
      }, ABORT_RETRY_INTERVAL_MS);

      return targetSessionID;
    },
  });

  return mutation;
};

export const useSendShell = (directory?: string) => {
  const serverId = useOpenCodeServerId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      sessionID,
      command,
    }: {
      sessionID: string;
      command: string;
    }) => {
      return runShell(sessionID, command, serverId);
    },
    onSuccess: (_data, variables) => {
      const { sessionID } = variables;

      queryClient.invalidateQueries({
        queryKey: serverScopedKey(sessionQueryKey(sessionID, directory), serverId),
      });
    },
  });
};

export const useAgents = (directory?: string, options?: { enabled?: boolean; serverId?: string }) => {
  const defaultServerId = useOpenCodeServerId()
  const serverId = options?.serverId ?? defaultServerId;
  return useQuery({
    queryKey: serverScopedKey(["opencode", "agents", directory], serverId),
    queryFn: () => listAgents(directory, serverId),
    enabled: options?.enabled ?? true,
  });
};

export const useSkills = (directory?: string, options?: { enabled?: boolean }) => {
  const serverId = useOpenCodeServerId();
  return useQuery({
    queryKey: serverScopedKey(["opencode", "skills", directory], serverId),
    queryFn: () => listSkills(directory, serverId),
    enabled: options?.enabled ?? true,
  });
};

export const useLoadSkill = (sessionID: string | undefined) => {
  const serverId = useOpenCodeServerId();
  return useMutation<void, Error, { skillName: string }>({
    mutationFn: async ({ skillName }: { skillName: string }) => {
      if (!sessionID) throw new Error("No active session");

      return activateSkill(sessionID, skillName, serverId);
    },
    onError: (error) => {
      showToast.error(error instanceof Error ? error.message : "Failed to load skill");
    },
  });
};
