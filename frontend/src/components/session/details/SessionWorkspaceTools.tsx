import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Settings2 } from 'lucide-react'
import { buildToolItems, isManagerOnlyNavItem, type NavItem } from '@/components/navigation/moreDrawerItems'
import { useOpenNavItem } from '@/hooks/useOpenNavItem'
import { isLocalOpenCodeServer, useRouteOpenCodeServerId } from '@/contexts/opencode-server-context'
import { useGitStatus } from '@/api/git'
import { parseRepoRoute } from '@/lib/navigation'
import { cn } from '@/lib/utils'

const REPO_SETTINGS_KEYS: ReadonlySet<string> = new Set([
  'mcp',
  'skills',
  'secrets',
  'actions',
  'reset-permissions',
])

const TILE_ORDER: readonly string[] = [
  'files',
  'source-control',
  'terminal',
  'walkthrough',
  'preview',
  'multi-runs',
  'schedules',
  'server-schedules',
]

const REPO_SETTINGS_ORDER: readonly string[] = [
  'mcp',
  'skills',
  'secrets',
  'actions',
  'reset-permissions',
]

const TILE_CLASS =
  'relative flex h-full min-h-[68px] flex-col items-center justify-center gap-1 rounded-xl border border-border bg-card px-2 py-3 text-center text-xs font-medium leading-tight text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

const SETTINGS_ITEM_CLASS =
  'flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-left text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

function orderIndex(order: readonly string[], key: string): number {
  const index = order.indexOf(key)
  return index === -1 ? order.length : index
}

function tileLabel(item: NavItem): string {
  return item.key === 'source-control' ? 'Git' : item.label
}

interface ToolTileProps {
  item: NavItem
  label: string
  badge?: number
  onClick: () => void
}

function ToolTile({ item, label, badge, onClick }: ToolTileProps) {
  const Icon = item.icon
  return (
    <button type="button" onClick={onClick} className={TILE_CLASS}>
      <Icon aria-hidden="true" className="size-4" />
      <span>{label}</span>
      {badge !== undefined && badge > 0 ? (
        <span className="absolute right-1 top-1 min-w-4 rounded-full bg-warning px-1 text-center text-2xs font-semibold leading-4 text-warning-foreground">
          {badge}
        </span>
      ) : null}
    </button>
  )
}

export interface SessionWorkspaceToolsProps {
  onClose?: () => void
  pathname?: string
  serverId?: string
  repoId?: number
}

export function SessionWorkspaceTools({ onClose, pathname, serverId, repoId }: SessionWorkspaceToolsProps) {
  const location = useLocation()
  const openNavItem = useOpenNavItem()
  const routeServerId = useRouteOpenCodeServerId()
  const effectivePathname = pathname ?? location.pathname
  const effectiveServerId = serverId ?? routeServerId
  const isRemote = !isLocalOpenCodeServer(effectiveServerId)
  const effectiveRepoId = isRemote
    ? undefined
    : repoId ?? parseRepoRoute(effectivePathname).repoId ?? undefined
  const { data: gitStatus } = useGitStatus(effectiveRepoId)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const items = buildToolItems(effectivePathname).filter(
    (item) => item.key !== 'sessions' && (!isRemote || !isManagerOnlyNavItem(item)),
  )
  const tiles = items
    .filter((item) => !REPO_SETTINGS_KEYS.has(item.key))
    .sort((a, b) => orderIndex(TILE_ORDER, a.key) - orderIndex(TILE_ORDER, b.key))
  const settingsItems = items
    .filter((item) => REPO_SETTINGS_KEYS.has(item.key))
    .sort((a, b) => orderIndex(REPO_SETTINGS_ORDER, a.key) - orderIndex(REPO_SETTINGS_ORDER, b.key))
  const dirtyCount = gitStatus?.files.length ?? 0

  const open = (item: NavItem) => {
    onClose?.()
    openNavItem(item)
  }

  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label="Workspace tools" className="grid grid-cols-4 gap-2">
        {tiles.map((item) => (
          <ToolTile
            key={item.key}
            item={item}
            label={tileLabel(item)}
            badge={item.key === 'source-control' ? dirtyCount : undefined}
            onClick={() => open(item)}
          />
        ))}
        {settingsItems.length > 0 ? (
          <button
            type="button"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((current) => !current)}
            className={cn(TILE_CLASS, settingsOpen && 'border-primary/40 bg-accent')}
          >
            <Settings2 aria-hidden="true" className="size-4" />
            <span>Repo Settings</span>
          </button>
        ) : null}
      </div>
      {settingsOpen && settingsItems.length > 0 ? (
        <div role="group" aria-label="Repository settings" className="grid grid-cols-2 gap-2">
          {settingsItems.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => open(item)}
                className={cn(SETTINGS_ITEM_CLASS, item.danger && 'text-destructive')}
              >
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                <span className="min-w-0 truncate">{item.label}</span>
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
