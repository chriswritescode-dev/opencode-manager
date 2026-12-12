import { useEffect, useMemo } from 'react'
import { useInfiniteQuery, type InfiniteData } from '@tanstack/react-query'
import { listSessionMessages, type SessionMessagesPage } from '@/api/opencode'
import { useOpenCodeServerId } from '@/contexts/opencode-server-context'
import { useSessionTranscript } from '@/hooks/useSessionTranscript'
import { serverScopedKey } from '@/lib/serverScope'
import { applyRevertBoundary } from '@/lib/sessionRevert'
import { buildSessionMediaIndex, type SessionMediaIndex } from './sessionMediaIndex'

const MEDIA_PAGE_SIZE = 80
const MAX_MEDIA_PAGES = 8

export interface SessionMediaIndexResult {
  index: SessionMediaIndex
  isBackfilling: boolean
  capped: boolean
  backfillError: boolean
  retryBackfill: () => void
}

export function useSessionMediaIndex(
  sessionId: string,
  directory: string,
  enabled: boolean,
  revertMessageID?: string,
): SessionMediaIndexResult {
  const serverId = useOpenCodeServerId()
  const transcript = useSessionTranscript(sessionId, directory)

  const query = useInfiniteQuery<
    SessionMessagesPage,
    Error,
    InfiniteData<SessionMessagesPage, string | undefined>,
    readonly unknown[],
    string | undefined
  >({
    queryKey: serverScopedKey(['opencode', 'session-media', sessionId], serverId),
    queryFn: ({ pageParam }) => listSessionMessages(
      sessionId,
      pageParam === undefined
        ? { limit: MEDIA_PAGE_SIZE }
        : { cursor: pageParam, limit: MEDIA_PAGE_SIZE },
      serverId,
    ),
    initialPageParam: undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: enabled && Boolean(sessionId && directory),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  })

  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage, data } = query
  const pageCount = data?.pages.length ?? 0

  useEffect(() => {
    if (!enabled || !hasNextPage || isFetchingNextPage || isFetchNextPageError || pageCount >= MAX_MEDIA_PAGES) return
    void fetchNextPage().catch(() => undefined)
  }, [enabled, hasNextPage, isFetchingNextPage, isFetchNextPageError, pageCount, fetchNextPage])

  const index = useMemo(() => {
    const seen = new Set<string>()
    const messages = [...transcript.messages]
    for (const message of messages) seen.add(message.id)
    for (const page of data?.pages ?? []) {
      for (const message of page.messages) {
        if (seen.has(message.id)) continue
        seen.add(message.id)
        messages.push(message)
      }
    }
    const bounded = applyRevertBoundary(messages, revertMessageID)
    return buildSessionMediaIndex(bounded, { directory })
  }, [data?.pages, directory, revertMessageID, transcript.messages])

  return {
    index,
    isBackfilling: enabled && !isFetchNextPageError && (
      query.isPending
      || (pageCount < MAX_MEDIA_PAGES && (hasNextPage || isFetchingNextPage))
    ),
    capped: pageCount >= MAX_MEDIA_PAGES && Boolean(hasNextPage),
    backfillError: enabled && isFetchNextPageError,
    retryBackfill: () => {
      void fetchNextPage().catch(() => undefined)
    },
  }
}
