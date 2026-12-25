import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useLocation } from 'react-router-dom'
import { Archive, Bot, X } from 'lucide-react'
import { useAllServerRecentSessions } from '@/hooks/useAllServerRecentSessions'
import { useMobileDrawer } from '@/hooks/useMobileDrawer'
import { useOpenCodeServers } from '@/hooks/useOpenCodeServers'
import { useSessionPickerNavigation } from '@/hooks/useSessionPickerNavigation'
import { parseRepoRoute, parseServerSessionRoute } from '@/lib/navigation'
import { buildScopedSessionKey } from '@/lib/sessionKey'
import { cn } from '@/lib/utils'
import { attentionKey } from '@/stores/sessionAttentionStore'
import { DrawerArchivedList } from './DrawerArchivedList'
import { DrawerSessionRow } from './DrawerSessionRow'
import { InboxCatchUpRow } from './InboxCatchUpRow'
import { LOCAL_SERVER_LABEL } from './LinkedServersNav'
import { useDrawerSessions, type DrawerSessionEntry } from './useDrawerSessions'
import { useInfiniteScrollSentinel } from './useInfiniteScrollSentinel'
import { initialServerSwitchState, type ServerSwitchState } from './serverSwitch'

const PEEK_MAX_PX = 56
const AXIS_LOCK_PX = 8
const GHOST_ROW_COUNT = 5

interface PeekGesture {
  x: number
  y: number
  axis: 'pending' | 'horizontal' | 'vertical'
}

function SectionHeading({ children }: { children: string }) {
  return (
    <h3 className="px-3 pb-1 pt-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">
      {children}
    </h3>
  )
}

interface AssistantRowProps {
  onSelect: () => void
  isCurrent: boolean
}

function AssistantRow({ onSelect, isCurrent }: AssistantRowProps) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={isCurrent ? 'page' : undefined}
      className={cn(
        'flex min-h-11 w-full items-center gap-3 bg-background px-3 text-left',
        isCurrent && 'bg-accent',
      )}
    >
      <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-accent text-foreground">
        <Bot className="size-3" aria-hidden="true" />
      </span>
      <span className="flex-1 text-sm text-foreground">Assistant</span>
    </button>
  )
}

function GhostRows() {
  return (
    <div role="status" aria-label="Loading sessions" className="flex flex-col">
      <span className="sr-only">Loading sessions…</span>
      {Array.from({ length: GHOST_ROW_COUNT }, (_, index) => (
        <div key={index} aria-hidden="true" className="flex min-h-11 items-center gap-3 px-3">
          <span className="size-5 shrink-0 animate-pulse rounded-md bg-muted" />
          <span className="h-3 flex-1 animate-pulse rounded-full bg-muted" />
        </div>
      ))}
    </div>
  )
}

interface SwitchNoticeProps {
  notice: string
  onDismiss?: () => void
}

function SwitchNotice({ notice, onDismiss }: SwitchNoticeProps) {
  return (
    <div
      role="status"
      className="mx-3 mt-3 flex items-start gap-2 rounded-xl border border-border bg-card px-3 py-2"
    >
      <p className="min-w-0 flex-1 pt-2 text-xs text-muted-foreground">{notice}</p>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notice"
        className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  )
}

interface DrawerSessionListProps {
  search?: string
  isSearching?: boolean
  switchState?: ServerSwitchState
  onSwitchLoaded?: () => void
  onSwitchFailed?: () => void
  onDismissNotice?: () => void
}

export function DrawerSessionList({
  search = '',
  isSearching = false,
  switchState = initialServerSwitchState,
  onSwitchLoaded,
  onSwitchFailed,
  onDismissNotice,
}: DrawerSessionListProps = {}) {
  const { close } = useMobileDrawer()
  const navigation = useSessionPickerNavigation({ mode: 'replace', onClose: close })
  const { pathname } = useLocation()
  const repoRoute = useMemo(() => parseRepoRoute(pathname), [pathname])
  const serverRoute = useMemo(() => parseServerSessionRoute(pathname), [pathname])
  const {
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
    fetchNextPage,
  } = useDrawerSessions(search, { debounceMs: 250 })
  const [showArchived, setShowArchived] = useState(false)
  const [peekOffset, setPeekOffset] = useState(0)
  const gesture = useRef<PeekGesture | null>(null)
  const isSwitching = switchState.status === 'switching'
  const sentinelRef = useInfiniteScrollSentinel({ enabled: canFetchNextPage, onLoadMore: fetchNextPage })
  const { servers } = useOpenCodeServers()
  const selectedServerName = isLocal
    ? LOCAL_SERVER_LABEL
    : (servers.find((server) => server.id === serverId)?.name ?? LOCAL_SERVER_LABEL)
  const pinnedAttentionKeys = useMemo(
    () =>
      pinned.length === 0
        ? undefined
        : new Set(pinned.map((entry) => attentionKey(entry.serverId, entry.session.id))),
    [pinned],
  )
  const { hasMultipleServers, entries: crossServerRecents } = useAllServerRecentSessions({
    enabled: !isSearching && !isSwitching,
    excludeKeys: pinnedAttentionKeys,
  })
  const displayedRecents = useMemo(() => {
    if (!hasMultipleServers) {
      return recents.map((entry) => ({ rowKey: entry.key, entry, serverLabel: undefined }))
    }
    const seen = new Set<string>()
    const combined: Array<{
      rowKey: string
      entry: DrawerSessionEntry
      serverLabel: string | undefined
    }> = []
    for (const entry of crossServerRecents) {
      const key = attentionKey(entry.serverId, entry.session.id)
      if (seen.has(key)) continue
      seen.add(key)
      combined.push({ rowKey: entry.key, entry, serverLabel: entry.serverName })
    }
    for (const entry of recents) {
      const key = attentionKey(entry.serverId, entry.session.id)
      if (seen.has(key)) continue
      seen.add(key)
      combined.push({
        rowKey: buildScopedSessionKey(entry.serverId, entry.session.location.directory, entry.session.id),
        entry,
        serverLabel: selectedServerName,
      })
    }
    return combined.sort((a, b) => b.entry.activityAt - a.entry.activityAt)
  }, [crossServerRecents, hasMultipleServers, recents, selectedServerName])

  const projectNames = useMemo(
    () =>
      Array.from(
        new Set([
          ...pinned.map((entry) => entry.projectName),
          ...(isSearching
            ? rows.map((entry) => entry.projectName)
            : displayedRecents.map((item) => item.entry.projectName)),
        ]),
      ),
    [displayedRecents, isSearching, pinned, rows],
  )

  useEffect(() => {
    if (!isSwitching) return
    if (isError) {
      onSwitchFailed?.()
      return
    }
    if (!isLoading && !isPlaceholderData) onSwitchLoaded?.()
  }, [isError, isLoading, isPlaceholderData, isSwitching, onSwitchFailed, onSwitchLoaded])

  useEffect(() => {
    if (isSwitching) setShowArchived(false)
  }, [isSwitching])

  const isCurrent = (entry: DrawerSessionEntry) => {
    if (entry.repo) {
      return repoRoute.repoId === entry.repo.id && repoRoute.sessionId === entry.session.id
    }
    return serverRoute?.serverId === entry.serverId && serverRoute.sessionId === entry.session.id
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    gesture.current = { x: event.clientX, y: event.clientY, axis: 'pending' }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = gesture.current
    if (!current) return
    const dx = event.clientX - current.x
    const dy = event.clientY - current.y
    if (current.axis === 'pending') {
      if (Math.abs(dx) < AXIS_LOCK_PX && Math.abs(dy) < AXIS_LOCK_PX) return
      current.axis = Math.abs(dx) > Math.abs(dy) ? 'horizontal' : 'vertical'
    }
    if (current.axis !== 'horizontal' || dx <= 0) return
    event.stopPropagation()
    setPeekOffset(Math.min(dx, PEEK_MAX_PX))
  }

  const handlePointerEnd = () => {
    gesture.current = null
    setPeekOffset(0)
  }

  if (showArchived) return <DrawerArchivedList onBack={() => setShowArchived(false)} />

  const notice = switchState.status === 'reverted' ? switchState.notice : null

  return (
    <div
      data-drawer-gesture={peekOffset > 0 ? 'ignore' : undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onPointerLeave={handlePointerEnd}
      className="flex flex-col pb-4"
    >
      {!isSearching && notice !== null && <SwitchNotice notice={notice} onDismiss={onDismissNotice} />}
      <InboxCatchUpRow isSearching={isSearching} />
      {isSwitching ? (
        <GhostRows />
      ) : isLoading ? (
        <p className="px-3 py-4 text-xs text-muted-foreground">Loading sessions...</p>
      ) : isError ? (
        <p className="px-3 py-4 text-xs text-muted-foreground">Failed to load sessions</p>
      ) : isSearching ? (
        <>
          {rows.length === 0 ? (
            <p className="px-3 py-4 text-xs text-muted-foreground">No sessions found</p>
          ) : (
            rows.map((entry) => (
              <DrawerSessionRow
                key={entry.key}
                entry={entry}
                projectNames={projectNames}
                isCurrent={isCurrent(entry)}
                peekOffset={peekOffset}
              />
            ))
          )}
          <div ref={sentinelRef} aria-hidden="true" className="h-1 w-full" />
          {isFetchingNextPage && (
            <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
              Loading more...
            </p>
          )}
          {isFetchNextPageError && (
            <button
              type="button"
              onClick={fetchNextPage}
              className="mt-1 flex min-h-11 w-full items-center px-3 text-left text-xs text-muted-foreground"
            >
              Retry loading more
            </button>
          )}
        </>
      ) : (
        <>
          {(isLocal || pinned.length > 0) && (
            <section aria-label="Pinned">
              <SectionHeading>Pinned</SectionHeading>
              {isLocal && (
                <AssistantRow
                  onSelect={() => navigation.onNavigate('/assistant')}
                  isCurrent={pathname === '/assistant'}
                />
              )}
              {pinned.map((entry) => (
                <DrawerSessionRow
                  key={entry.key}
                  entry={entry}
                  projectNames={projectNames}
                  isCurrent={isCurrent(entry)}
                  peekOffset={peekOffset}
                />
              ))}
            </section>
          )}
          <section aria-label="Recents">
            <SectionHeading>Recents</SectionHeading>
            {displayedRecents.length === 0 ? (
              <p className="px-3 py-2 text-xs text-muted-foreground">No sessions</p>
            ) : (
              displayedRecents.map((item) => (
                <DrawerSessionRow
                  key={item.rowKey}
                  entry={item.entry}
                  projectNames={projectNames}
                  isCurrent={isCurrent(item.entry)}
                  peekOffset={peekOffset}
                  serverLabel={item.serverLabel}
                />
              ))
            )}
          </section>
          <div ref={sentinelRef} aria-hidden="true" className="h-1 w-full" />
          {isFetchingNextPage && (
            <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
              Loading more...
            </p>
          )}
          {isFetchNextPageError && (
            <button
              type="button"
              onClick={fetchNextPage}
              className="mt-1 flex min-h-11 w-full items-center px-3 text-left text-xs text-muted-foreground"
            >
              Retry loading more
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowArchived(true)}
            className="mt-2 flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm text-muted-foreground"
          >
            <Archive className="size-4 shrink-0" aria-hidden="true" />
            Archived
          </button>
        </>
      )}
    </div>
  )
}
