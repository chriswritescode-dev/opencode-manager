import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import type { SessionInfo } from '@opencode-manager/shared/opencode'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import { findRepoForDirectory } from '@/components/navigation/sidebar-session-tree'
import { ErrorBanner } from '@/components/ui/error-banner'
import { useSessionsAcrossDirectories } from '@/hooks/useOpenCode'
import { useNavigableRepos } from '@/hooks/useSidebarRepoGroups'
import { formatCompactTokens } from '@/lib/contextUsage'
import { getServerSessionPath, getSessionPath, withQueryParam } from '@/lib/navigation'
import type { ResolvedUsageRange } from '@/lib/usageRange'
import { formatUsd, totalTokens } from '@/lib/usageStats'

interface UsageSessionsTableProps {
  serverId: string
  range: ResolvedUsageRange
}

const SESSION_PAGE_LIMIT = 100
const MAX_SESSION_PAGES = 5
const SESSION_CAP = SESSION_PAGE_LIMIT * MAX_SESSION_PAGES
const INITIAL_ROWS = 10
const ROW_INCREMENT = 10

function hasSpendOrTokens(session: SessionInfo): boolean {
  return session.cost > 0 || totalTokens(session.tokens) > 0
}

function isSessionActiveInRange(session: SessionInfo, range: ResolvedUsageRange): boolean {
  if (range.from !== undefined && session.time.updated < range.from) return false
  if (range.to !== undefined && session.time.created > range.to) return false
  return true
}

export function UsageSessionsTable({ serverId, range }: UsageSessionsTableProps) {
  const {
    data: sessions,
    isLoading,
    isError,
    error,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useSessionsAcrossDirectories([], {
    allDirectories: true,
    limit: SESSION_PAGE_LIMIT,
    serverId,
  })
  const isLocal = serverId === LOCAL_OPENCODE_SERVER_ID
  const { repos } = useNavigableRepos(isLocal)
  const location = useLocation()
  const [showCount, setShowCount] = useState(INITIAL_ROWS)

  const panelId = useMemo(
    () => new URLSearchParams(location.search).get('panel'),
    [location.search],
  )

  const hasLoadedSessions = sessions.length > 0
  const oldestLoadedUpdated = hasLoadedSessions
    ? sessions[sessions.length - 1].time.updated
    : undefined
  const isOldestLoadedInRange =
    range.from === undefined ||
    (oldestLoadedUpdated !== undefined && oldestLoadedUpdated >= range.from)
  const isAtSessionCap = sessions.length >= SESSION_CAP
  const showsCapNote = isAtSessionCap && hasNextPage && isOldestLoadedInRange
  const willLoadMoreSessions =
    hasLoadedSessions && hasNextPage === true && !isError && !isAtSessionCap && isOldestLoadedInRange

  useEffect(() => {
    if (!willLoadMoreSessions || isFetchingNextPage) return
    void fetchNextPage()
  }, [fetchNextPage, isFetchingNextPage, sessions.length, willLoadMoreSessions])

  const sortedSessions = useMemo(
    () =>
      sessions
        .filter((session) => isSessionActiveInRange(session, range) && hasSpendOrTokens(session))
        .sort((a, b) => b.cost - a.cost || totalTokens(b.tokens) - totalTokens(a.tokens)),
    [sessions, range],
  )

  const visibleSessions = sortedSessions.slice(0, showCount)

  function sessionLinkPath(path: string): string {
    return panelId ? withQueryParam(path, 'panel', panelId) : path
  }

  function renderTitle(session: SessionInfo) {
    const title = session.title ?? session.id
    if (isLocal) {
      const repo = findRepoForDirectory(repos, session.location.directory)
      if (repo) {
        return (
          <Link
            to={sessionLinkPath(getSessionPath(repo.id, session.id))}
            className="transition-colors hover:text-primary"
          >
            {title}
          </Link>
        )
      }
      return <span>{title}</span>
    }
    return (
      <Link
        to={sessionLinkPath(getServerSessionPath(serverId, session.id))}
        className="transition-colors hover:text-primary"
      >
        {title}
      </Link>
    )
  }

  return (
    <div className="space-y-3">
      <h2 className="text-sm font-medium">Sessions by spend</h2>
      <p className="text-xs text-muted-foreground">
        Lifetime totals of sessions active in this range.
      </p>
      {isError && sessions.length === 0 ? (
        <ErrorBanner
          title="Sessions unavailable"
          summary="This OpenCode server could not list its sessions."
          detail={error instanceof Error ? error.message : undefined}
        />
      ) : sortedSessions.length === 0 &&
        (isLoading || isFetchingNextPage || willLoadMoreSessions) ? (
        <p className="text-sm text-muted-foreground">Loading sessions…</p>
      ) : sortedSessions.length === 0 ? (
        <p className="text-sm text-muted-foreground">No sessions in this range.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-sm">
              <thead className="border-b border-border/60 text-xs uppercase text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2.5 text-left font-medium">
                    Session
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    Input
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    Output
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    Cache read
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    Cost
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {visibleSessions.map((session) => (
                  <tr key={session.id}>
                    <td className="px-3 py-2.5">{renderTitle(session)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatCompactTokens(session.tokens.input)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatCompactTokens(session.tokens.output)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatCompactTokens(session.tokens.cache.read)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {formatUsd(session.cost)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sortedSessions.length > showCount && (
            <button
              type="button"
              onClick={() => setShowCount((count) => count + ROW_INCREMENT)}
              className="text-xs font-medium text-primary hover:underline"
            >
              Show more
            </button>
          )}
          {showsCapNote && (
            <p className="text-xs text-muted-foreground">
              {`Ranked from the ${SESSION_CAP} most recently active sessions.`}
            </p>
          )}
        </>
      )}
      {isError && sessions.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Some sessions could not be loaded, so this ranking may be incomplete.
        </p>
      )}
    </div>
  )
}
