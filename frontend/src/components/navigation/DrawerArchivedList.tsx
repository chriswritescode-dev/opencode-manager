import { useCallback, useMemo, useState } from 'react'
import { ChevronLeft, Trash2 } from 'lucide-react'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import type { Repo, Session } from '@/api/types'
import { findRemoteProjectForSession, remoteProjectName } from '@/api/opencode'
import { DeleteSessionDialog } from '@/components/session/DeleteSessionDialog'
import { useSessionsAcrossDirectories } from '@/hooks/useOpenCode'
import { useOpenCodeProjects } from '@/hooks/useRemoteProjects'
import { useRepoWorktrees } from '@/hooks/useRepoWorktrees'
import { useNavigableRepos } from '@/hooks/useSidebarRepoGroups'
import { useSidebarServerSelection } from '@/hooks/useSidebarServerSelection'
import { useSessionLifecycleActions } from '@/hooks/useSessionLifecycleActions'
import { getRepoDisplayName } from '@/lib/utils'
import {
  buildRepoByDirectory,
  buildRepoByProjectId,
  resolveLocalSessionRepo,
} from './sidebar-session-tree'
import { useInfiniteScrollSentinel } from './useInfiniteScrollSentinel'

interface ArchivedSessionRowProps {
  session: Session
  projectName: string
  serverId: string
}

function ArchivedSessionRow({ session, projectName, serverId }: ArchivedSessionRowProps) {
  const lifecycle = useSessionLifecycleActions(session, serverId)
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  const title = session.title || 'Untitled Session'

  return (
    <div className="flex min-h-11 items-center gap-3 px-3">
      <div className="min-w-0 flex-1">
        <span className="block overflow-hidden whitespace-nowrap text-sm text-foreground [mask-image:linear-gradient(to_right,black_calc(100%_-_20px),transparent)]">
          {title}
        </span>
        <span className="block text-xs text-muted-foreground">{projectName}</span>
      </div>
      <button
        type="button"
        onClick={() => void lifecycle.toggleArchived().catch(() => undefined)}
        className="flex min-h-11 shrink-0 items-center rounded-full border border-border px-3 text-xs font-medium text-foreground"
      >
        Unarchive
      </button>
      <button
        type="button"
        aria-label={`Delete ${title}`}
        onClick={() => setIsDeleteOpen(true)}
        className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground"
      >
        <Trash2 className="size-4" aria-hidden="true" />
      </button>
      <DeleteSessionDialog
        open={isDeleteOpen}
        onOpenChange={setIsDeleteOpen}
        onConfirm={() => {
          setIsDeleteOpen(false)
          void lifecycle.remove().catch(() => undefined)
        }}
        onCancel={() => setIsDeleteOpen(false)}
      />
    </div>
  )
}

interface DrawerArchivedListProps {
  onBack: () => void
}

export function DrawerArchivedList({ onBack }: DrawerArchivedListProps) {
  const [serverId] = useSidebarServerSelection()
  const isLocal = serverId === LOCAL_OPENCODE_SERVER_ID
  const { repos } = useNavigableRepos(isLocal)
  const { projects, isFetchingInitial: isProjectsFetching } = useOpenCodeProjects(serverId)
  const repoByDirectory = useMemo(() => buildRepoByDirectory(repos), [repos])
  const repoByProjectId = useMemo(
    () => (isLocal ? buildRepoByProjectId(repos, projects) : new Map<string, Repo>()),
    [isLocal, repos, projects],
  )
  const {
    data,
    isLoading,
    isError,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = useSessionsAcrossDirectories([], {
    allDirectories: true,
    archived: true,
    serverId,
  })

  const hasUnmatchedLocalSession = useMemo(() => {
    if (!isLocal || isProjectsFetching) return false
    return data.some(
      (session) =>
        Boolean(session.time.archived) &&
        !resolveLocalSessionRepo({ session, repoByDirectory, repoByProjectId }),
    )
  }, [data, isLocal, isProjectsFetching, repoByDirectory, repoByProjectId])
  const { worktrees } = useRepoWorktrees(repos, hasUnmatchedLocalSession)
  const worktreeByDirectory = useMemo(
    () => new Map(worktrees.map((worktree) => [worktree.directory, worktree])),
    [worktrees],
  )

  const rows = useMemo(() => {
    const entries: Array<{ session: Session; projectName: string }> = []
    for (const session of data) {
      if (!session.time.archived) continue
      const directory = session.location.directory
      if (isLocal) {
        const repo = resolveLocalSessionRepo({
          session,
          repoByDirectory,
          repoByProjectId,
          worktreeByDirectory,
        })
        if (!repo) continue
        entries.push({ session, projectName: getRepoDisplayName(repo) })
      } else {
        const project = findRemoteProjectForSession(projects, session)
        entries.push({ session, projectName: project ? remoteProjectName(project) : directory })
      }
    }
    entries.sort((a, b) => b.session.time.updated - a.session.time.updated)
    return entries
  }, [data, isLocal, projects, repoByDirectory, repoByProjectId, worktreeByDirectory])

  const canFetchNextPage = Boolean(hasNextPage && !isFetchingNextPage && !isFetchNextPageError)
  const loadMore = useCallback(() => {
    void fetchNextPage()
  }, [fetchNextPage])
  const sentinelRef = useInfiniteScrollSentinel({ enabled: canFetchNextPage, onLoadMore: loadMore })

  return (
    <div className="flex flex-col pb-4">
      <div className="flex min-h-11 items-center gap-2 px-1">
        <button
          type="button"
          aria-label="Back to sessions"
          onClick={onBack}
          className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground"
        >
          <ChevronLeft className="size-5" aria-hidden="true" />
        </button>
        <h3 className="text-sm font-semibold text-foreground">Archived</h3>
      </div>
      {isLoading ? (
        <p className="px-3 py-4 text-xs text-muted-foreground">Loading archived sessions...</p>
      ) : isError ? (
        <p className="px-3 py-4 text-xs text-muted-foreground">Failed to load archived sessions</p>
      ) : rows.length === 0 ? (
        <p className="px-3 py-4 text-xs text-muted-foreground">No archived sessions</p>
      ) : (
        rows.map((row) => (
          <ArchivedSessionRow
            key={row.session.id}
            session={row.session}
            projectName={row.projectName}
            serverId={serverId}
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
          onClick={loadMore}
          className="mt-1 flex min-h-11 w-full items-center px-3 text-left text-xs text-muted-foreground"
        >
          Retry loading more
        </button>
      )}
    </div>
  )
}
