import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { z } from 'zod'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { format, startOfDay } from 'date-fns'
import { ChevronsUpDown, MoreHorizontal, Pin, PinOff, Plus } from 'lucide-react'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { OpenCodeServerProvider } from '@/contexts/OpenCodeServerContext'
import { useOpenCodeServerId } from '@/contexts/opencode-server-context'
import { openCodeLocationQueryOptions } from '@/lib/openCodeLocation'
import { deleteSession as deleteSessionOnServer } from '@/api/opencode'
import type { Repo, Session } from '@/api/types'
import { ACTIVE_WORK_GROUPS, MS_PER_MINUTE, formatActivityEmptyMessage } from '@/lib/activeWork'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { SessionStatusIndicator } from '@/components/ui/session-status-indicator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { DeleteSessionDialog } from '@/components/session/DeleteSessionDialog'
import { ProjectPickerContent } from '@/components/session/ProjectPickerContent'
import { AddRepoDialog } from '@/components/repo/AddRepoDialog'
import { LocalRepoNewSessionButton } from '@/components/navigation/RepoSessionNav'
import { RemoteProjectNavList } from '@/components/navigation/RemoteProjectNav'
import { PickerSearchBar } from '@/components/session/PickerSearchBar'
import { optionId, usePickerCursor, usePickerKeyNav } from '@/components/session/picker-cursor'
import { partitionSessions } from '@/components/session/session-partition'
import {
  buildRepoByDirectory,
  buildRepoByProjectId,
  isRepoReady,
  resolveLocalSessionRepo,
} from '@/components/navigation/sidebar-session-tree'
import { useDeleteSession } from '@/hooks/useOpenCode'
import { useActiveWork, useActivityWindowMinutes } from '@/hooks/useActiveWork'
import { activeWorkSessionsQueryKey } from '@/lib/queryInvalidation'
import { showToast } from '@/lib/toast'
import { useSessionSearch } from '@/hooks/useSessionSearch'
import { useSessionPins, useToggleSessionPin } from '@/hooks/useSessionPins'
import { usePersistentBoolean } from '@/hooks/usePersistentBoolean'
import { useNavigableRepos } from '@/hooks/useSidebarRepoGroups'
import { useOpenCodeProjects } from '@/hooks/useRemoteProjects'
import { useSessionStatusForSession } from '@/stores/sessionStatusStore'
import { useShortcutActions } from '@/contexts/keyboard-shortcuts-context'
import { useSettings } from '@/hooks/useSettings'
import {
  buildAllPinnedSessionKeys,
  buildPinnedSessionKeys,
  buildScopedSessionKey,
  getSessionKey,
} from '@/lib/sessionKey'
import { formatShortcutLabel, resolveShortcutBindings } from '@/lib/keyboardShortcuts'
import { cn, formatShortRelativeTime, getRepoDisplayName } from '@/lib/utils'
import { FINE_POINTER_MEDIA_QUERY, useMediaQuery } from '@/hooks/useMediaQuery'

const ALL_PROJECTS_STORAGE_KEY = 'oc:session-picker:all-projects'
const UNTITLED_SESSION_TITLE = 'Untitled Session'
const NEAR_BOTTOM_PX = 240

const sessionPickerTabSchema = z.enum(['active', 'sessions', 'projects'])

type SessionPickerTab = z.infer<typeof sessionPickerTabSchema>

const SESSION_PICKER_TABS: SessionPickerTab[] = ['active', 'sessions', 'projects']

const SESSION_PICKER_TAB_LABELS = {
  active: 'Activity',
  sessions: 'Sessions',
  projects: 'Projects',
} satisfies Record<SessionPickerTab, string>

function nextSessionPickerTab(tab: SessionPickerTab, tabs: SessionPickerTab[]): SessionPickerTab {
  const index = tabs.indexOf(tab)
  return tabs[(index + 1) % tabs.length]
}

function sessionsTabLabel(scopeEnabled: boolean, allProjects: boolean): string {
  if (!scopeEnabled) return SESSION_PICKER_TAB_LABELS.sessions
  return allProjects ? 'All sessions' : 'This project'
}

export interface RemotePickerScope {
  serverId: string
  serverName?: string
  projectDirectory?: string
  projectId?: string
  isPending?: boolean
}

type SessionPickerDialogProps = Omit<
  SessionPickerPanelProps,
  'searchTrailing' | 'onAddRepo' | 'renderTitle'
> & {
  onOpenChange: (open: boolean) => void
}

interface SessionPickerRow {
  key: string
  session: Session
  repo?: Repo
  serverId?: string
  serverName?: string
  updatedAt?: number
}

interface SessionPickerSection {
  id: string
  heading: string
  rows: SessionPickerRow[]
}

function buildSections(
  sessions: Session[],
  pinnedKeys: ReadonlySet<string>,
  keyFn: (session: Session) => string,
  resolveRepo?: (session: Session) => Repo | undefined,
): SessionPickerSection[] {
  const { pinned, today, older } = partitionSessions(sessions, pinnedKeys, keyFn)
  const toRows = (group: Session[]): SessionPickerRow[] =>
    group.map((session) => ({ key: keyFn(session), session, repo: resolveRepo?.(session) }))

  const sections: SessionPickerSection[] = []
  const pinnedRows = toRows(pinned)
  if (pinnedRows.length > 0) sections.push({ id: 'pinned', heading: 'Pinned', rows: pinnedRows })
  const todayRows = toRows(today)
  if (todayRows.length > 0) sections.push({ id: 'today', heading: 'Today', rows: todayRows })

  const currentYear = new Date().getFullYear()
  const byDay = new Map<number, SessionPickerRow[]>()
  for (const row of toRows(older)) {
    const day = startOfDay(new Date(row.session.time.updated)).getTime()
    const existing = byDay.get(day)
    if (existing) existing.push(row)
    else byDay.set(day, [row])
  }
  for (const [day, rows] of byDay) {
    const date = new Date(day)
    const heading =
      date.getFullYear() === currentYear ? format(date, 'EEE, MMM d') : format(date, 'EEE, MMM d, yyyy')
    sections.push({ id: `day-${day}`, heading, rows })
  }
  return sections
}

function stripTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, '')
}

function relativeSubpath(base: string, target: string): string {
  const baseSegments = stripTrailingSlashes(base).split('/').filter(Boolean)
  const targetSegments = stripTrailingSlashes(target).split('/').filter(Boolean)
  let common = 0
  while (
    common < baseSegments.length &&
    common < targetSegments.length &&
    baseSegments[common] === targetSegments[common]
  ) {
    common += 1
  }
  const upward = baseSegments.length - common
  const downward = targetSegments.slice(common)
  return [...Array.from({ length: upward }, () => '..'), ...downward].join('/')
}

function sessionRootDirectory(session: Session): string {
  const directory = stripTrailingSlashes(session.location.directory)
  const subpath = session.subpath
  if (!subpath) return directory
  const depth = subpath.split('/').filter(Boolean).length
  let root = directory
  for (let index = 0; index < depth; index += 1) {
    const separator = root.lastIndexOf('/')
    if (separator <= 0) break
    root = root.slice(0, separator)
  }
  return root
}

function isPathInside(base: string, target: string): boolean {
  const normalizedBase = stripTrailingSlashes(base)
  if (target === normalizedBase) return true
  return target.startsWith(`${normalizedBase}/`)
}

function sessionWorktreeLabel(session: Session, canonical: string | undefined): string | undefined {
  if (!canonical) return undefined
  const root = sessionRootDirectory(session)
  if (isPathInside(canonical, root)) return undefined
  const segments = root.split('/').filter(Boolean)
  return segments[segments.length - 1]
}

function SessionPickerGutter({ sessionID, isActive }: { sessionID: string; isActive: boolean }) {
  const status = useSessionStatusForSession(sessionID)
  if (status.type !== 'idle') {
    return (
      <SessionStatusIndicator sessionID={sessionID} />
    )
  }
  if (isActive) {
    return <span aria-hidden="true">●</span>
  }
  return null
}

interface SessionPickerRowItemProps {
  row: SessionPickerRow
  index: number
  optionId: string
  isCursor: boolean
  isActive: boolean
  isPinned: boolean
  isPendingDelete: boolean
  showRepo: boolean
  showActions: boolean
  canDelete?: boolean
  label?: string
  onOpen: (row: SessionPickerRow) => void
  onHover: (index: number) => void
  onTogglePin: (row: SessionPickerRow) => void
  onRequestDelete: (row: SessionPickerRow) => void
  registerRef: (key: string, node: HTMLDivElement | null) => void
}

const SessionPickerRowItem = memo(function SessionPickerRowItem({
  row,
  index,
  optionId,
  isCursor,
  isActive,
  isPinned,
  isPendingDelete,
  showRepo,
  showActions,
  canDelete = true,
  label,
  onOpen,
  onHover,
  onTogglePin,
  onRequestDelete,
  registerRef,
}: SessionPickerRowItemProps) {
  return (
    <div
      ref={(node) => registerRef(row.key, node)}
      role="presentation"
      onPointerMove={(event) => {
        if (event.pointerType === 'mouse') onHover(index)
      }}
      className={cn(
        'group flex items-center rounded-md text-sm min-h-8 pointer-coarse:min-h-11',
        isPendingDelete
          ? 'bg-destructive text-destructive-foreground'
          : isCursor
            ? 'bg-primary text-primary-foreground'
            : 'hover:bg-accent',
      )}
    >
      <div
        role="option"
        id={optionId}
        aria-selected={isCursor}
        onClick={() => onOpen(row)}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-2"
      >
        <span className="flex w-4 shrink-0 items-center justify-center">
          <SessionPickerGutter sessionID={row.session.id} isActive={isActive} />
        </span>
        <span
          className={cn(
            'min-w-0 flex-1 truncate',
            isPendingDelete
              ? 'text-destructive-foreground'
              : isCursor
                ? 'text-primary-foreground'
                : isActive
                  ? 'text-primary'
                  : 'text-foreground',
          )}
        >
          {isPendingDelete ? 'Press Ctrl+D again to confirm' : row.session.title || UNTITLED_SESSION_TITLE}
        </span>
        <span
          className={cn(
            'flex shrink-0 items-center gap-2 text-xs',
            isPendingDelete
              ? 'text-destructive-foreground/80'
              : isCursor
                ? 'text-primary-foreground/80'
                : 'text-muted-foreground',
          )}
        >
          {showRepo && row.repo ? (
            <span className="max-w-32 truncate">{getRepoDisplayName(row.repo)}</span>
          ) : null}
          {showRepo && !row.repo && (row.serverName || row.serverId) ? (
            <span className="max-w-32 truncate">{row.serverName ?? row.serverId}</span>
          ) : null}
          {!showRepo && label && <span className="max-w-32 truncate">{label}</span>}
          <span>{formatShortRelativeTime(new Date(row.updatedAt ?? row.session.time.updated))}</span>
        </span>
      </div>
      <div className="flex shrink-0 items-center pr-1">
        {showActions ? <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              aria-label="Session actions"
              onClick={(event) => event.stopPropagation()}
              className={cn(
                'h-7 w-7 p-0 shrink-0 pointer-coarse:h-11 pointer-coarse:w-11 pointer-coarse:opacity-100',
                isCursor || isPendingDelete ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
              )}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="z-[200]" onClick={(event) => event.stopPropagation()}>
            <DropdownMenuItem onClick={() => onTogglePin(row)}>
              {isPinned ? <PinOff className="h-4 w-4 mr-2" /> : <Pin className="h-4 w-4 mr-2" />}
              {isPinned ? 'Unpin' : 'Pin'}
            </DropdownMenuItem>
            {canDelete && (
              <DropdownMenuItem onClick={() => onRequestDelete(row)}>Delete</DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu> : null}
      </div>
    </div>
  )
})

interface SessionPickerRowActionsOptions {
  directories: string[]
  activeSessionID?: string
  onSelectSession: (session: Session, repo: Repo) => void
  onSelectRemoteSession?: (session: Session, serverId: string) => void
  onDeleteActiveSession: () => void
}

interface SessionPickerRowActions {
  pinnedKeys: ReadonlySet<string>
  isRowPinned: (row: SessionPickerRow) => boolean
  pendingDeleteKey: string | null
  clearPendingDelete: () => void
  openRow: (row: SessionPickerRow | undefined) => void
  deleteRow: (row: SessionPickerRow | undefined) => void
  handleTogglePin: (row: SessionPickerRow) => void
  handleRequestDelete: (row: SessionPickerRow) => void
  deleteDialogProps: {
    open: boolean
    onOpenChange: (open: boolean) => void
    onConfirm: () => void
    onCancel: () => void
    isDeleting: boolean
  }
}

function useSessionPickerRowActions({
  directories,
  activeSessionID,
  onSelectSession,
  onSelectRemoteSession,
  onDeleteActiveSession,
}: SessionPickerRowActionsOptions): SessionPickerRowActions {
  const { data: sessionPins } = useSessionPins()
  const togglePin = useToggleSessionPin()
  const pinnedKeys = useMemo(
    () => buildPinnedSessionKeys(sessionPins ?? [], LOCAL_OPENCODE_SERVER_ID),
    [sessionPins],
  )
  const allPinnedKeys = useMemo(() => buildAllPinnedSessionKeys(sessionPins ?? []), [sessionPins])
  const deleteSession = useDeleteSession(directories)
  const queryClient = useQueryClient()
  const [rowToDelete, setRowToDelete] = useState<SessionPickerRow | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [pendingDeleteKey, setPendingDeleteKey] = useState<string | null>(null)

  const clearPendingDelete = useCallback(() => {
    setPendingDeleteKey(null)
  }, [])

  const openRow = useCallback(
    (row: SessionPickerRow | undefined) => {
      if (!row) return
      if (row.serverId) {
        onSelectRemoteSession?.(row.session, row.serverId)
        return
      }
      if (row.repo) onSelectSession(row.session, row.repo)
    },
    [onSelectSession, onSelectRemoteSession],
  )

  const performDelete = useCallback(
    async (row: SessionPickerRow) => {
      if (row.session.id === activeSessionID) onDeleteActiveSession()
      const serverId = row.serverId
      if (!serverId) {
        await deleteSession
          .mutateAsync({ id: row.session.id, directory: row.session.location.directory })
          .catch(() => undefined)
        return
      }
      setIsDeleting(true)
      try {
        await deleteSessionOnServer(row.session.id, serverId)
        showToast.success('Session deleted')
      } catch {
        showToast.error('Failed to delete sessions')
      } finally {
        setIsDeleting(false)
        void queryClient.invalidateQueries({ queryKey: activeWorkSessionsQueryKey(serverId) })
      }
    },
    [deleteSession, activeSessionID, onDeleteActiveSession, queryClient],
  )

  const deleteRow = useCallback(
    (row: SessionPickerRow | undefined) => {
      if (!row) return
      if (pendingDeleteKey !== row.key) {
        setPendingDeleteKey(row.key)
        return
      }
      void performDelete(row).finally(() => {
        setPendingDeleteKey(null)
      })
    },
    [pendingDeleteKey, performDelete],
  )

  const isRowPinned = useCallback(
    (row: SessionPickerRow) =>
      allPinnedKeys.has(
        buildScopedSessionKey(
          row.serverId ?? LOCAL_OPENCODE_SERVER_ID,
          row.session.location.directory,
          row.session.id,
        ),
      ),
    [allPinnedKeys],
  )

  const handleTogglePin = useCallback(
    (row: SessionPickerRow) => {
      const serverId = row.serverId ?? LOCAL_OPENCODE_SERVER_ID
      togglePin.mutate({
        sessionId: row.session.id,
        directory: row.session.location.directory,
        serverId,
        pinned: !allPinnedKeys.has(
          buildScopedSessionKey(serverId, row.session.location.directory, row.session.id),
        ),
      })
    },
    [togglePin, allPinnedKeys],
  )

  const handleRequestDelete = useCallback((row: SessionPickerRow) => {
    setRowToDelete(row)
  }, [])

  const confirmDelete = useCallback(() => {
    if (!rowToDelete) return
    void performDelete(rowToDelete).finally(() => {
      setRowToDelete(null)
    })
  }, [rowToDelete, performDelete])

  const deleteDialogProps = useMemo(
    () => ({
      open: rowToDelete !== null,
      onOpenChange: (nextOpen: boolean) => {
        if (!nextOpen) setRowToDelete(null)
      },
      onConfirm: () => {
        void confirmDelete()
      },
      onCancel: () => setRowToDelete(null),
      isDeleting: deleteSession.isPending || isDeleting,
    }),
    [rowToDelete, confirmDelete, deleteSession.isPending, isDeleting],
  )

  return {
    pinnedKeys,
    isRowPinned,
    pendingDeleteKey,
    clearPendingDelete,
    openRow,
    deleteRow,
    handleTogglePin,
    handleRequestDelete,
    deleteDialogProps,
  }
}

interface SessionPickerListProps {
  listId: string
  optionBaseId: string
  ariaLabel: string
  sections: SessionPickerSection[]
  rows: SessionPickerRow[]
  rowIndexByKey: ReadonlyMap<string, number>
  cursorIndex: number
  activeSessionID?: string
  isRowPinned: (row: SessionPickerRow) => boolean
  pendingDeleteKey: string | null
  showRepo: boolean
  showRowActions?: boolean
  canDelete?: boolean
  labelFor?: (row: SessionPickerRow) => string | undefined
  emptyState: React.ReactNode
  onOpenRow: (row: SessionPickerRow) => void
  onHoverRow: (index: number) => void
  onTogglePin: (row: SessionPickerRow) => void
  onRequestDelete: (row: SessionPickerRow) => void
  registerRef: (key: string, node: HTMLDivElement | null) => void
  listRef?: React.RefObject<HTMLDivElement | null>
  onScroll?: (event: React.UIEvent<HTMLDivElement>) => void
  children?: React.ReactNode
}

function SessionPickerList({
  listId,
  optionBaseId,
  ariaLabel,
  sections,
  rows,
  rowIndexByKey,
  cursorIndex,
  activeSessionID,
  isRowPinned,
  pendingDeleteKey,
  showRepo,
  showRowActions = true,
  canDelete = true,
  labelFor,
  emptyState,
  onOpenRow,
  onHoverRow,
  onTogglePin,
  onRequestDelete,
  registerRef,
  listRef,
  onScroll,
  children,
}: SessionPickerListProps) {
  return (
    <div
      ref={listRef}
      role="listbox"
      id={listId}
      aria-label={ariaLabel}
      onScroll={onScroll}
      className="mt-3 min-h-0 flex-1 overflow-y-auto rounded-md"
    >
      {rows.length === 0 ? (
        <div className="p-4 text-sm text-muted-foreground">{emptyState}</div>
      ) : (
        <>
          {sections.map((section) => (
            <div
              key={section.id}
              role="group"
              aria-labelledby={`${optionBaseId}-heading-${section.id}`}
            >
              <div
                id={`${optionBaseId}-heading-${section.id}`}
                className="pl-8 pr-2 pt-2 pb-1 text-xs font-semibold text-muted-foreground"
              >
                {section.heading}
              </div>
              {section.rows.map((row) => {
                const index = rowIndexByKey.get(row.key) ?? -1
                return (
                  <SessionPickerRowItem
                    key={row.key}
                    row={row}
                    index={index}
                    optionId={optionId(optionBaseId, index)}
                    isCursor={index === cursorIndex}
                    isActive={row.session.id === activeSessionID}
                    isPinned={isRowPinned(row)}
                    isPendingDelete={pendingDeleteKey === row.key}
                    showRepo={showRepo}
                    showActions={showRowActions}
                    canDelete={canDelete}
                    label={labelFor?.(row)}
                    onOpen={onOpenRow}
                    onHover={onHoverRow}
                    onTogglePin={onTogglePin}
                    onRequestDelete={onRequestDelete}
                    registerRef={registerRef}
                  />
                )
              })}
            </div>
          ))}
          {children}
        </>
      )}
    </div>
  )
}

interface SessionPickerContentProps {
  open: boolean
  currentRepo: Repo | undefined
  activeSessionID?: string
  onSelectSession: (session: Session, repo: Repo) => void
  onSelectRemoteSession?: (session: Session, serverId: string) => void
  onDeleteActiveSession: () => void
  allProjects: boolean
  scopeEnabled: boolean
  onToggleAllProjects?: () => void
  switchHint: string
  searchInputRef: React.RefObject<HTMLInputElement | null>
  searchTrailing?: React.ReactNode
}

function SessionPickerContent({
  open,
  currentRepo,
  activeSessionID,
  onSelectSession,
  onSelectRemoteSession,
  onDeleteActiveSession,
  allProjects,
  scopeEnabled,
  onToggleAllProjects,
  switchHint,
  searchInputRef,
  searchTrailing,
}: SessionPickerContentProps) {
  const { repos } = useNavigableRepos()
  const { projects: localProjects } = useOpenCodeProjects(LOCAL_OPENCODE_SERVER_ID, {
    enabled: allProjects,
  })
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const optionBaseId = useId()

  const repoByDirectory = useMemo(() => {
    const map = buildRepoByDirectory(repos)
    if (currentRepo) map.set(currentRepo.fullPath, currentRepo)
    return map
  }, [repos, currentRepo])

  const repoByProjectId = useMemo(
    () => (allProjects ? buildRepoByProjectId(repos, localProjects) : new Map<string, Repo>()),
    [allProjects, repos, localProjects],
  )

  const serverId = useOpenCodeServerId()
  const locationQuery = useQuery({
    ...openCodeLocationQueryOptions(currentRepo?.fullPath ?? '', serverId),
    enabled: !allProjects && Boolean(currentRepo?.fullPath),
  })

  const location = locationQuery.data
  const locationPending = !allProjects && Boolean(currentRepo?.fullPath) && locationQuery.isPending
  const projectOption = useMemo(() => {
    if (allProjects || !location || location.project.id === 'global') return undefined
    return {
      id: location.project.id,
      subpath: relativeSubpath(location.project.directory, location.directory),
    }
  }, [allProjects, location])

  const directories = useMemo(() => {
    if (allProjects) {
      const paths = repos.map((repo) => repo.fullPath)
      if (currentRepo) paths.push(currentRepo.fullPath)
      return Array.from(new Set(paths))
    }
    if (locationPending) return []
    return currentRepo ? [currentRepo.fullPath] : []
  }, [allProjects, repos, currentRepo, locationPending])

  const {
    query,
    setQuery,
    trimmedQuery,
    filteredSessions,
    isSearchPending,
    isLoading,
    fetchNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    canFetchNextPage,
  } = useSessionSearch(directories, { allDirectories: allProjects, project: projectOption })

  const isPickerLoading = isLoading || locationPending

  const resolveRepo = useCallback(
    (session: Session) =>
      resolveLocalSessionRepo({ session, repoByDirectory, repoByProjectId }) ?? currentRepo,
    [repoByDirectory, repoByProjectId, currentRepo],
  )

  const {
    pinnedKeys,
    isRowPinned,
    pendingDeleteKey,
    clearPendingDelete,
    openRow,
    deleteRow,
    handleTogglePin,
    handleRequestDelete,
    deleteDialogProps,
  } = useSessionPickerRowActions({
    directories,
    activeSessionID,
    onSelectSession,
    onSelectRemoteSession,
    onDeleteActiveSession,
  })

  const sections = useMemo(
    () =>
      buildSections(
        filteredSessions.filter((session) => Boolean(resolveRepo(session))),
        pinnedKeys,
        getSessionKey,
        resolveRepo,
      ),
    [filteredSessions, pinnedKeys, resolveRepo],
  )
  const rows = useMemo(() => sections.flatMap((section) => section.rows), [sections])

  const activeRow = useMemo(
    () => rows.find((row) => row.session.id === activeSessionID),
    [rows, activeSessionID],
  )
  const defaultCursorKey = !trimmedQuery && activeRow ? activeRow.key : rows[0]?.key ?? null

  const {
    rowIndexByKey,
    cursorIndex,
    cursorRow,
    registerRef,
    moveCursor: moveCursorRaw,
    resetCursor,
  } = usePickerCursor(rows, defaultCursorKey)

  const moveCursor = useCallback(
    (index: number) => {
      clearPendingDelete()
      moveCursorRaw(index)
    },
    [clearPendingDelete, moveCursorRaw],
  )

  useEffect(() => {
    resetCursor()
    clearPendingDelete()
  }, [trimmedQuery, allProjects, resetCursor, clearPendingDelete])

  const handleSearchKeyDown = usePickerKeyNav({
    rows,
    cursorIndex,
    cursorRow,
    moveCursor,
    onOpenRow: openRow,
    onDeleteRow: deleteRow,
    onToggleAllProjects,
  })

  const handleListScroll = useCallback(
    (event: React.UIEvent<HTMLDivElement>) => {
      const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
      if (scrollHeight - scrollTop - clientHeight <= NEAR_BOTTOM_PX && canFetchNextPage) {
        void fetchNextPage()
      }
    },
    [canFetchNextPage, fetchNextPage],
  )

  useEffect(() => {
    if (!open) return
    const node = listRef.current
    const isNearBottom = node
      ? node.scrollHeight - node.scrollTop - node.clientHeight <= NEAR_BOTTOM_PX
      : rows.length === 0
    if (!isLoading && isNearBottom && canFetchNextPage) {
      void fetchNextPage()
    }
  }, [open, isLoading, rows, canFetchNextPage, fetchNextPage])

  const labelFor = useCallback(
    (row: SessionPickerRow) =>
      allProjects ? undefined : sessionWorktreeLabel(row.session, location?.project.canonical),
    [allProjects, location?.project.canonical],
  )

  return (
    <>
      <div className="mt-4 flex min-h-0 flex-1 flex-col">
        <PickerSearchBar
          inputRef={searchInputRef}
          listId={listId}
          open={open}
          activeDescendantId={cursorIndex >= 0 ? optionId(optionBaseId, cursorIndex) : undefined}
          value={query}
          onChange={setQuery}
          onKeyDown={handleSearchKeyDown}
          placeholder="Search sessions..."
          name="session-picker-search"
          trailing={searchTrailing}
        />

        <SessionPickerList
          listRef={listRef}
          listId={listId}
          optionBaseId={optionBaseId}
          ariaLabel="Sessions"
          sections={sections}
          rows={rows}
          rowIndexByKey={rowIndexByKey}
          cursorIndex={cursorIndex}
          activeSessionID={activeSessionID}
          isRowPinned={isRowPinned}
          pendingDeleteKey={pendingDeleteKey}
          showRepo={allProjects}
          labelFor={labelFor}
          emptyState={
            isPickerLoading
              ? 'Loading sessions...'
              : isSearchPending
                ? 'Searching sessions...'
                : trimmedQuery
                  ? 'No sessions found'
                  : 'No sessions yet'
          }
          onOpenRow={openRow}
          onHoverRow={moveCursor}
          onTogglePin={handleTogglePin}
          onRequestDelete={handleRequestDelete}
          registerRef={registerRef}
          onScroll={handleListScroll}
        >
          {isFetchNextPageError && (
            <div className="flex flex-col items-center gap-2 py-4">
              <p className="text-sm text-muted-foreground">Failed to load more sessions</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  void fetchNextPage()
                }}
                disabled={isFetchingNextPage}
              >
                Retry
              </Button>
            </div>
          )}
          {isFetchingNextPage && rows.length > 0 && (
            <div className="py-4 text-center text-sm text-muted-foreground">Loading more sessions...</div>
          )}
        </SessionPickerList>

        <div className="mt-2 shrink-0 px-4 text-xs text-muted-foreground pointer-coarse:hidden sm:px-0">
          ↑↓ move · Enter open · Ctrl+D delete
          {scopeEnabled ? ` · Ctrl+A ${allProjects ? 'this project' : 'all sessions'}` : ''}
          {switchHint ? ` · ${switchHint} projects` : ''}
        </div>
      </div>

      <DeleteSessionDialog {...deleteDialogProps} />
    </>
  )
}

interface ActivePickerContentProps {
  open: boolean
  activeSessionID?: string
  onSelectSession: (session: Session, repo: Repo) => void
  onSelectRemoteSession?: (session: Session, serverId: string) => void
  onDeleteActiveSession: () => void
  switchHint: string
  searchInputRef: React.RefObject<HTMLInputElement | null>
  searchTrailing?: React.ReactNode
}

function ActivePickerContent({
  open,
  activeSessionID,
  onSelectSession,
  onSelectRemoteSession,
  onDeleteActiveSession,
  switchHint,
  searchInputRef,
  searchTrailing,
}: ActivePickerContentProps) {
  const windowMinutes = useActivityWindowMinutes()
  const { groups, isLoading, isError } = useActiveWork(windowMinutes * MS_PER_MINUTE)

  const listId = useId()
  const optionBaseId = useId()

  const [query, setQuery] = useState('')
  const trimmedQuery = query.trim()

  const sections = useMemo(() => {
    const needle = trimmedQuery.toLowerCase()
    return ACTIVE_WORK_GROUPS.flatMap((definition) => {
      const rows: SessionPickerRow[] = []
      for (const item of groups[definition.key]) {
        if (needle && !(item.session.title ?? '').toLowerCase().includes(needle)) continue
        rows.push({
          key: item.key,
          session: item.session,
          repo: item.repo ?? undefined,
          serverId: item.serverId ?? undefined,
          serverName: item.serverName ?? undefined,
          updatedAt: item.updatedAt,
        })
      }
      return rows.length > 0 ? [{ id: definition.key, heading: definition.heading, rows }] : []
    })
  }, [groups, trimmedQuery])

  const rows = useMemo(() => sections.flatMap((section) => section.rows), [sections])
  const activeRow = useMemo(
    () => rows.find((row) => row.session.id === activeSessionID),
    [rows, activeSessionID],
  )
  const defaultCursorKey = !trimmedQuery && activeRow ? activeRow.key : rows[0]?.key ?? null

  const {
    rowIndexByKey,
    cursorIndex,
    cursorRow,
    registerRef,
    moveCursor: moveCursorRaw,
    resetCursor,
  } = usePickerCursor(rows, defaultCursorKey)

  const directories = useMemo(
    () =>
      Array.from(
        new Set(rows.filter((row) => !row.serverId).map((row) => row.session.location.directory)),
      ),
    [rows],
  )

  const {
    isRowPinned,
    pendingDeleteKey,
    clearPendingDelete,
    openRow,
    deleteRow,
    handleTogglePin,
    handleRequestDelete,
    deleteDialogProps,
  } = useSessionPickerRowActions({
    directories,
    activeSessionID,
    onSelectSession,
    onSelectRemoteSession,
    onDeleteActiveSession,
  })

  const moveCursor = useCallback(
    (index: number) => {
      clearPendingDelete()
      moveCursorRaw(index)
    },
    [clearPendingDelete, moveCursorRaw],
  )

  useEffect(() => {
    resetCursor()
    clearPendingDelete()
  }, [trimmedQuery, resetCursor, clearPendingDelete])

  const handleSearchKeyDown = usePickerKeyNav({
    rows,
    cursorIndex,
    cursorRow,
    moveCursor,
    onOpenRow: openRow,
    onDeleteRow: deleteRow,
  })

  const emptyState = isLoading
    ? 'Loading sessions...'
    : isError
      ? 'Failed to load active sessions'
      : trimmedQuery
        ? 'No sessions found'
        : formatActivityEmptyMessage(windowMinutes)

  return (
    <>
      <div className="mt-4 flex min-h-0 flex-1 flex-col">
        <PickerSearchBar
          inputRef={searchInputRef}
          listId={listId}
          open={open}
          activeDescendantId={cursorIndex >= 0 ? optionId(optionBaseId, cursorIndex) : undefined}
          value={query}
          onChange={setQuery}
          onKeyDown={handleSearchKeyDown}
          placeholder="Search sessions..."
          name="active-picker-search"
          trailing={searchTrailing}
        />

        <SessionPickerList
          listId={listId}
          optionBaseId={optionBaseId}
          ariaLabel="Active sessions"
          sections={sections}
          rows={rows}
          rowIndexByKey={rowIndexByKey}
          cursorIndex={cursorIndex}
          activeSessionID={activeSessionID}
          isRowPinned={isRowPinned}
          pendingDeleteKey={pendingDeleteKey}
          showRepo
          emptyState={emptyState}
          onOpenRow={openRow}
          onHoverRow={moveCursor}
          onTogglePin={handleTogglePin}
          onRequestDelete={handleRequestDelete}
          registerRef={registerRef}
        />

        <div className="mt-2 shrink-0 px-4 text-xs text-muted-foreground pointer-coarse:hidden sm:px-0">
          ↑↓ move · Enter open · Ctrl+D delete
          {switchHint ? ` · ${switchHint} sessions` : ''}
        </div>
      </div>

      <DeleteSessionDialog {...deleteDialogProps} />
    </>
  )
}

interface RemoteSessionPickerContentProps {
  open: boolean
  serverName?: string
  projectDirectory?: string
  projectId?: string
  isPending?: boolean
  activeSessionID?: string
  onSelectSession: (session: Session) => void
  switchHint: string
  searchInputRef: React.RefObject<HTMLInputElement | null>
  searchTrailing?: React.ReactNode
}

function RemoteSessionPickerContent({
  open,
  serverName,
  projectDirectory,
  projectId,
  isPending = false,
  activeSessionID,
  onSelectSession,
  switchHint,
  searchInputRef,
  searchTrailing,
}: RemoteSessionPickerContentProps) {
  const serverId = useOpenCodeServerId()
  const { data: sessionPins } = useSessionPins()
  const togglePin = useToggleSessionPin()
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const optionBaseId = useId()
  const projectOption = useMemo(
    () => (projectId ? { id: projectId } : undefined),
    [projectId],
  )
  const pinnedKeys = useMemo(
    () => buildPinnedSessionKeys(sessionPins ?? [], serverId),
    [sessionPins, serverId],
  )
  const isRowPinned = useCallback(
    (row: SessionPickerRow) => pinnedKeys.has(row.key),
    [pinnedKeys],
  )
  const handleTogglePin = useCallback(
    (row: SessionPickerRow) => {
      togglePin.mutate({
        sessionId: row.session.id,
        directory: row.session.location.directory,
        serverId,
        pinned: !pinnedKeys.has(row.key),
      })
    },
    [togglePin, pinnedKeys, serverId],
  )

  const {
    query,
    setQuery,
    trimmedQuery,
    filteredSessions,
    isSearchPending,
    isLoading,
    fetchNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    canFetchNextPage,
  } = useSessionSearch(projectDirectory ? [projectDirectory] : [], {
    allDirectories: projectDirectory === undefined && !projectId && !isPending,
    project: projectOption,
  })

  const sections = useMemo(
    () => buildSections(filteredSessions, pinnedKeys, getSessionKey),
    [filteredSessions, pinnedKeys],
  )
  const rows = useMemo(() => sections.flatMap((section) => section.rows), [sections])

  const activeRow = useMemo(
    () => rows.find((row) => row.session.id === activeSessionID),
    [rows, activeSessionID],
  )
  const defaultCursorKey = !trimmedQuery && activeRow ? activeRow.key : rows[0]?.key ?? null

  const {
    rowIndexByKey,
    cursorIndex,
    cursorRow,
    registerRef,
    moveCursor,
    resetCursor,
  } = usePickerCursor(rows, defaultCursorKey)

  const openRow = useCallback(
    (row: SessionPickerRow | undefined) => {
      if (row) onSelectSession(row.session)
    },
    [onSelectSession],
  )

  useEffect(() => {
    resetCursor()
  }, [trimmedQuery, resetCursor])

  const handleSearchKeyDown = usePickerKeyNav({
    rows,
    cursorIndex,
    cursorRow,
    moveCursor,
    onOpenRow: openRow,
  })

  const handleListScroll = useCallback(
    (event: React.UIEvent<HTMLDivElement>) => {
      const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
      if (scrollHeight - scrollTop - clientHeight <= NEAR_BOTTOM_PX && canFetchNextPage) {
        void fetchNextPage()
      }
    },
    [canFetchNextPage, fetchNextPage],
  )

  const labelFor = useCallback(() => serverName, [serverName])

  return (
    <div className="mt-4 flex min-h-0 flex-1 flex-col">
      <PickerSearchBar
        inputRef={searchInputRef}
        listId={listId}
        open={open}
        activeDescendantId={cursorIndex >= 0 ? optionId(optionBaseId, cursorIndex) : undefined}
        value={query}
        onChange={setQuery}
        onKeyDown={handleSearchKeyDown}
        placeholder="Search sessions..."
        name="remote-session-picker-search"
        trailing={searchTrailing}
      />

      <SessionPickerList
        listRef={listRef}
        listId={listId}
        optionBaseId={optionBaseId}
        ariaLabel="Sessions"
        sections={sections}
        rows={rows}
        rowIndexByKey={rowIndexByKey}
        cursorIndex={cursorIndex}
        activeSessionID={activeSessionID}
        isRowPinned={isRowPinned}
        pendingDeleteKey={null}
        showRepo={false}
        canDelete={false}
        labelFor={labelFor}
        emptyState={
          isLoading
            ? 'Loading sessions...'
            : isSearchPending
              ? 'Searching sessions...'
              : trimmedQuery
                ? 'No sessions found'
                : 'No sessions yet'
        }
        onOpenRow={openRow}
        onHoverRow={moveCursor}
        onTogglePin={handleTogglePin}
        onRequestDelete={() => undefined}
        registerRef={registerRef}
        onScroll={handleListScroll}
      >
        {isFetchNextPageError && (
          <div className="flex flex-col items-center gap-2 py-4">
            <p className="text-sm text-muted-foreground">Failed to load more sessions</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void fetchNextPage()
              }}
              disabled={isFetchingNextPage}
            >
              Retry
            </Button>
          </div>
        )}
        {isFetchingNextPage && rows.length > 0 && (
          <div className="py-4 text-center text-sm text-muted-foreground">Loading more sessions...</div>
        )}
      </SessionPickerList>

      <div className="mt-2 shrink-0 px-4 text-xs text-muted-foreground pointer-coarse:hidden sm:px-0">
        ↑↓ move · Enter open
        {switchHint ? ` · ${switchHint} sessions` : ''}
      </div>
    </div>
  )
}

interface RemoteProjectPickerContentProps {
  serverId: string
  open: boolean
  searchInputRef: React.RefObject<HTMLInputElement | null>
  searchTrailing?: React.ReactNode
  onOpenProject: (path: string) => void
  onSelectSession: (path: string) => void
}

function RemoteProjectPickerContent({
  serverId,
  open,
  searchInputRef,
  searchTrailing,
  onOpenProject,
  onSelectSession,
}: RemoteProjectPickerContentProps) {
  const listId = useId()
  const [query, setQuery] = useState('')

  return (
    <div className="mt-4 flex min-h-0 flex-1 flex-col">
      <PickerSearchBar
        inputRef={searchInputRef}
        listId={listId}
        open={open}
        activeDescendantId={undefined}
        value={query}
        onChange={setQuery}
        onKeyDown={() => undefined}
        placeholder="Search projects..."
        name="remote-project-picker-search"
        trailing={searchTrailing}
      />

      <div className="mt-3 min-h-0 flex-1 overflow-y-auto rounded-md">
        <RemoteProjectNavList
          serverId={serverId}
          isVisible={open}
          search={query}
          onOpenProject={onOpenProject}
          onSelectSession={onSelectSession}
        />
      </div>
    </div>
  )
}

export interface SessionPickerPanelProps {
  open: boolean
  currentRepo: Repo | undefined
  activeSessionID?: string
  onSelectSession: (session: Session, repo: Repo) => void
  onSelectRemoteSession?: (session: Session, serverId: string) => void
  onDeleteActiveSession: () => void
  onSelectRepo: (repo: Repo) => void
  onNavigate: (path: string) => void
  remote?: RemotePickerScope
  searchTrailing?: React.ReactNode
  onAddRepo?: () => void
  renderTitle?: (label: string) => React.ReactNode
}

export function SessionPickerPanel(props: SessionPickerPanelProps) {
  if (!props.remote) return <SessionPickerPanelBody {...props} />
  return (
    <OpenCodeServerProvider serverId={props.remote.serverId}>
      <SessionPickerPanelBody {...props} />
    </OpenCodeServerProvider>
  )
}

function SessionPickerPanelBody({
  open,
  currentRepo,
  activeSessionID,
  onSelectSession,
  onSelectRemoteSession,
  onDeleteActiveSession,
  onSelectRepo,
  onNavigate,
  remote,
  searchTrailing,
  onAddRepo,
  renderTitle,
}: SessionPickerPanelProps) {
  const searchInputRef = useRef<HTMLInputElement>(null)
  const activeSearchInputRef = useRef<HTMLInputElement>(null)
  const projectSearchInputRef = useRef<HTMLInputElement>(null)
  const focusSearchAfterSwitchRef = useRef(false)
  const scopePressRef = useRef(false)
  const hasFinePointer = useMediaQuery(FINE_POINTER_MEDIA_QUERY)
  const [addRepoOpen, setAddRepoOpen] = useState(false)
  const [allProjectsPreference, toggleAllProjects] = usePersistentBoolean(ALL_PROJECTS_STORAGE_KEY, false)
  const { preferences } = useSettings()
  const switchHint = useMemo(
    () => {
      const bindings = resolveShortcutBindings(preferences)
      return formatShortcutLabel(
        bindings.shortcuts.switchPickerTab,
        bindings.directShortcuts.includes('switchPickerTab'),
        bindings.leaderKey,
      )
    },
    [preferences],
  )
  const isRemote = remote !== undefined
  const [activeTab, setActiveTab] = useState<SessionPickerTab>('sessions')
  const [prevOpen, setPrevOpen] = useState(open)

  if (prevOpen !== open) {
    setPrevOpen(open)
    if (open) setActiveTab('sessions')
  }

  const scopeEnabled = !isRemote && Boolean(currentRepo)
  const allProjects = scopeEnabled ? allProjectsPreference : true
  const readyRepo = scopeEnabled && currentRepo && isRepoReady(currentRepo) ? currentRepo : undefined

  const toggleTab = useCallback(() => {
    focusSearchAfterSwitchRef.current = true
    setActiveTab((current) => nextSessionPickerTab(current, SESSION_PICKER_TABS))
  }, [])

  useShortcutActions({ switchPickerTab: open ? toggleTab : undefined })

  useEffect(() => {
    if (!open) {
      focusSearchAfterSwitchRef.current = false
      return
    }
    if (!hasFinePointer && !focusSearchAfterSwitchRef.current) return
    const frame = requestAnimationFrame(() => {
      focusSearchAfterSwitchRef.current = false
      if (activeTab === 'projects') projectSearchInputRef.current?.focus()
      else if (activeTab === 'active') activeSearchInputRef.current?.focus()
      else searchInputRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [open, activeTab, hasFinePointer])

  const addRepoButton = isRemote ? null : (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label="Add repository"
      onClick={() => {
        if (onAddRepo) onAddRepo()
        else setAddRepoOpen(true)
      }}
      className="h-9 w-9 shrink-0"
    >
      <Plus className="h-4 w-4" />
    </Button>
  )

  const newSessionButton = readyRepo ? (
    <LocalRepoNewSessionButton repo={readyRepo} onOpenSession={onNavigate} />
  ) : (
    addRepoButton
  )

  const withTrailing = (action: React.ReactNode): React.ReactNode => {
    if (!searchTrailing && !action) return undefined
    return (
      <div className="flex shrink-0 items-center gap-1">
        {searchTrailing}
        {action}
      </div>
    )
  }

  const sessionsTrailing = withTrailing(newSessionButton)
  const projectsTrailing = withTrailing(addRepoButton)

  const canToggleScope = scopeEnabled && activeTab === 'sessions'

  const handleSessionsPointerDown = () => {
    scopePressRef.current = canToggleScope
  }

  const handleSessionsClick = () => {
    if (!canToggleScope || !scopePressRef.current) return
    scopePressRef.current = false
    toggleAllProjects()
  }

  const handleSessionsKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!canToggleScope) return
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    toggleAllProjects()
  }

  return (
    <>
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          const parsedTab = sessionPickerTabSchema.safeParse(value)
          if (parsedTab.success) setActiveTab(parsedTab.data)
        }}
        className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-0"
      >
        <div className="shrink-0 px-4 pt-4 sm:px-0 sm:pt-6">
          {renderTitle?.(SESSION_PICKER_TAB_LABELS[activeTab])}
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="active">{SESSION_PICKER_TAB_LABELS.active}</TabsTrigger>
            <TabsTrigger
              value="sessions"
              onPointerDown={handleSessionsPointerDown}
              onClick={handleSessionsClick}
              onKeyDown={handleSessionsKeyDown}
            >
              {sessionsTabLabel(scopeEnabled, allProjects)}
              {scopeEnabled && (
                <ChevronsUpDown aria-hidden="true" className="ml-1 h-3 w-3 shrink-0 opacity-60" />
              )}
            </TabsTrigger>
            <TabsTrigger value="projects">{SESSION_PICKER_TAB_LABELS.projects}</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent
          value="active"
          className="mt-0 flex min-h-0 w-full min-w-0 flex-1 flex-col px-0"
        >
          <OpenCodeServerProvider serverId={LOCAL_OPENCODE_SERVER_ID}>
            <ActivePickerContent
              open={open}
              activeSessionID={activeSessionID}
              onSelectSession={onSelectSession}
              onSelectRemoteSession={onSelectRemoteSession}
              onDeleteActiveSession={onDeleteActiveSession}
              switchHint={switchHint}
              searchInputRef={activeSearchInputRef}
              searchTrailing={sessionsTrailing}
            />
          </OpenCodeServerProvider>
        </TabsContent>
        <TabsContent
          value="sessions"
          className="mt-0 flex min-h-0 w-full min-w-0 flex-1 flex-col px-0"
        >
          {remote ? (
            <RemoteSessionPickerContent
              open={open}
              serverName={remote.serverName}
              projectDirectory={remote.projectDirectory}
              projectId={remote.projectId}
              isPending={remote.isPending}
              activeSessionID={activeSessionID}
              onSelectSession={(session) => onSelectRemoteSession?.(session, remote.serverId)}
              switchHint={switchHint}
              searchInputRef={searchInputRef}
              searchTrailing={sessionsTrailing}
            />
          ) : (
            <SessionPickerContent
              open={open}
              currentRepo={currentRepo}
              activeSessionID={activeSessionID}
              onSelectSession={onSelectSession}
              onSelectRemoteSession={onSelectRemoteSession}
              onDeleteActiveSession={onDeleteActiveSession}
              allProjects={allProjects}
              scopeEnabled={scopeEnabled}
              onToggleAllProjects={scopeEnabled ? toggleAllProjects : undefined}
              switchHint={switchHint}
              searchInputRef={searchInputRef}
              searchTrailing={sessionsTrailing}
            />
          )}
        </TabsContent>
        <TabsContent
          value="projects"
          className="mt-0 flex min-h-0 w-full min-w-0 flex-1 flex-col px-0"
        >
          {remote ? (
            <RemoteProjectPickerContent
              serverId={remote.serverId}
              open={open}
              searchInputRef={projectSearchInputRef}
              searchTrailing={projectsTrailing}
              onOpenProject={onNavigate}
              onSelectSession={onNavigate}
            />
          ) : (
            <ProjectPickerContent
              open={open}
              currentRepo={currentRepo}
              onSelectRepo={onSelectRepo}
              onNavigate={onNavigate}
              switchHint={switchHint}
              searchInputRef={projectSearchInputRef}
              searchTrailing={projectsTrailing}
            />
          )}
        </TabsContent>
      </Tabs>
      {addRepoOpen && !onAddRepo && <AddRepoDialog open onOpenChange={setAddRepoOpen} />}
    </>
  )
}

export function SessionPickerDialog({
  open,
  onOpenChange,
  currentRepo,
  activeSessionID,
  onSelectSession,
  onSelectRemoteSession,
  onDeleteActiveSession,
  onSelectRepo,
  onNavigate,
  remote,
}: SessionPickerDialogProps) {
  const hasFinePointer = useMediaQuery(FINE_POINTER_MEDIA_QUERY)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        mobileFullscreen
        className="flex min-h-0 w-full min-w-0 flex-col gap-0 p-0 sm:h-[70vh] sm:max-w-3xl sm:p-6"
        onEscapeKeyDown={() => onOpenChange(false)}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (!hasFinePointer && event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus()
          }
        }}
      >
        <SessionPickerPanel
          open={open}
          currentRepo={currentRepo}
          activeSessionID={activeSessionID}
          onSelectSession={onSelectSession}
          onSelectRemoteSession={onSelectRemoteSession}
          onDeleteActiveSession={onDeleteActiveSession}
          onSelectRepo={onSelectRepo}
          onNavigate={onNavigate}
          remote={remote}
          renderTitle={(label) => <DialogTitle className="sr-only">{label}</DialogTitle>}
        />
      </DialogContent>
    </Dialog>
  )
}
