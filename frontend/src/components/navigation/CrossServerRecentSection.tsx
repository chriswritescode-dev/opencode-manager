import { useMemo } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { LOCAL_OPENCODE_SERVER_ID } from '@opencode-manager/shared/schemas'
import {
  useAllServerRecentSessions,
  type CrossServerRecentEntry,
} from '@/hooks/useAllServerRecentSessions'
import { usePersistentBoolean } from '@/hooks/usePersistentBoolean'
import { DrawerSessionRow } from './DrawerSessionRow'
import { SessionNavRow } from './RepoSessionNav'
import type { SidebarSessionItem } from './sidebar-session-tree'

const COLLAPSED_STORAGE_KEY = 'oc:navigation:cross-server-recents-collapsed'

interface CrossServerRecentBaseProps {
  enabled?: boolean
  isCurrent: (entry: CrossServerRecentEntry) => boolean
}

interface CrossServerRecentDrawerProps extends CrossServerRecentBaseProps {
  variant: 'drawer'
  peekOffset?: number
}

interface CrossServerRecentSidebarProps extends CrossServerRecentBaseProps {
  variant: 'sidebar'
  onSelectSession: (path: string) => void
}

type CrossServerRecentSectionProps =
  | CrossServerRecentDrawerProps
  | CrossServerRecentSidebarProps

function toSidebarItem(entry: CrossServerRecentEntry): SidebarSessionItem {
  return {
    key: entry.key,
    session: entry.session,
    repoId: entry.repo?.id ?? 0,
    serverId: entry.serverId === LOCAL_OPENCODE_SERVER_ID ? undefined : entry.serverId,
    repoLabel: `${entry.projectName} · ${entry.serverName}`,
    branchLabel: null,
    isWorktree: false,
    isPinned: entry.isPinned,
    path: entry.path,
  }
}

export function CrossServerRecentSection(props: CrossServerRecentSectionProps) {
  const { enabled, isCurrent } = props
  const [collapsed, toggleCollapsed] = usePersistentBoolean(COLLAPSED_STORAGE_KEY, false)
  const { hasMultipleServers, entries, isLoading } = useAllServerRecentSessions({
    enabled,
    includeIndicators: !collapsed,
  })
  const projectNames = useMemo(
    () => Array.from(new Set(entries.map((entry) => entry.projectName))),
    [entries],
  )

  if (!hasMultipleServers || (!isLoading && entries.length === 0)) return null

  const headerContent = (
    <>
      {collapsed ? (
        <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
      ) : (
        <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
      )}
      <span>Recent across servers</span>
      {entries.length > 0 && (
        <span className="ml-auto text-2xs tabular-nums text-muted-foreground">
          {entries.length}
        </span>
      )}
    </>
  )

  if (props.variant === 'drawer') {
    return (
      <section aria-label="Recent across servers">
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={toggleCollapsed}
          className="flex min-h-11 w-full items-center gap-1 px-3 pt-2 text-left text-xs font-medium uppercase tracking-wider text-muted-foreground"
        >
          {headerContent}
        </button>
        {!collapsed &&
          entries.map((entry) => (
            <DrawerSessionRow
              key={entry.key}
              entry={entry}
              projectNames={projectNames}
              isCurrent={isCurrent(entry)}
              peekOffset={props.peekOffset ?? 0}
              serverLabel={entry.serverName}
            />
          ))}
      </section>
    )
  }

  return (
    <section aria-label="Recent across servers" className="border-b border-border">
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={toggleCollapsed}
        className="flex h-8 w-full items-center gap-1 px-3 text-left text-xs font-medium uppercase tracking-wider text-muted-foreground hover:text-foreground"
      >
        {headerContent}
      </button>
      {!collapsed &&
        entries.map((entry) => (
          <SessionNavRow
            key={entry.key}
            item={toSidebarItem(entry)}
            isCurrent={isCurrent(entry)}
            onSelect={props.onSelectSession}
            repoLabel={entry.projectName}
            serverLabel={entry.serverName}
            stackRepoLabel
          />
        ))}
    </section>
  )
}
