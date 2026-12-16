import { useEffect, useMemo, useState } from 'react'
import { Check, ChevronDown, Laptop, Pencil, RefreshCw, Server, Settings2 } from 'lucide-react'
import {
  LOCAL_OPENCODE_SERVER_ID,
  type OpenCodeServer,
  type OpenCodeServerStatus,
} from '@opencode-manager/shared/schemas'
import { useOpenCodeServers, useOpenCodeServerStatuses } from '@/hooks/useOpenCodeServers'
import { useSettingsDialog } from '@/hooks/useSettingsDialog'
import { useSidebarServerSelection } from '@/hooks/useSidebarServerSelection'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import {
  LOCAL_SERVER_LABEL,
  LocalActivityIndicator,
  OtherServersAttention,
  ServerActivityIndicator,
} from './LinkedServersNav'
import { SERVER_STATUS_GRACE_MS, serverStatusLabel, type ServerSwitchState } from './serverSwitch'

interface DrawerServerSwitcherProps {
  switchState: ServerSwitchState
  onSelect: (serverId: string) => void
}

function localServerStatusLabel(
  status: OpenCodeServerStatus | undefined,
  graceElapsed: number,
): string {
  if (status === undefined) return 'Connected'
  return serverStatusLabel(status, graceElapsed)
}

interface ServerMenuItemProps {
  name: string
  serverId: string
  status: string
  active: boolean
  local: boolean
  onSelect: () => void
}

function ServerMenuItem({ name, serverId, status, active, local, onSelect }: ServerMenuItemProps) {
  return (
    <DropdownMenuItem onSelect={onSelect} aria-current={active ? 'true' : undefined} className="gap-2">
      {local ? <Laptop className="size-4 shrink-0" /> : <Server className="size-4 shrink-0" />}
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {local ? <LocalActivityIndicator /> : <ServerActivityIndicator serverId={serverId} />}
      <span className="shrink-0 text-xs text-muted-foreground">{status}</span>
      {active && <Check className="size-4 shrink-0" />}
    </DropdownMenuItem>
  )
}

function localStatusHasOutage(status: OpenCodeServerStatus | undefined): boolean {
  return status !== undefined && !status.connected
}

function enabledServersOf(servers: OpenCodeServer[]): OpenCodeServer[] {
  return servers
    .filter((server) => server.enabled)
    .sort((a, b) => a.name.localeCompare(b.name))
}

export function DrawerServerSwitcher({ switchState, onSelect }: DrawerServerSwitcherProps) {
  const { servers, isLoading } = useOpenCodeServers()
  const { statusById, refetch } = useOpenCodeServerStatuses()
  const { openTab } = useSettingsDialog()
  const [selectedServerId] = useSidebarServerSelection()
  const [graceElapsed, setGraceElapsed] = useState(0)

  useEffect(() => {
    const startedAt = Date.now()
    const timer = setTimeout(() => setGraceElapsed(Date.now() - startedAt), SERVER_STATUS_GRACE_MS)
    return () => clearTimeout(timer)
  }, [])

  const enabledServers = useMemo(() => enabledServersOf(servers), [servers])
  const localStatus = statusById[LOCAL_OPENCODE_SERVER_ID]
  const localStatusLabel = localServerStatusLabel(localStatus, graceElapsed)
  const selectedServer = enabledServers.find((server) => server.id === selectedServerId)
  const effectiveSelectedServerId = selectedServer ? selectedServer.id : LOCAL_OPENCODE_SERVER_ID
  const selectedName = selectedServer?.name ?? LOCAL_SERVER_LABEL
  const localHealthy = localStatus?.connected !== false
  const hasOutage =
    localStatusHasOutage(localStatus) ||
    enabledServers.some((server) => statusById[server.id]?.connected === false)
  const isSwitching = switchState.status === 'switching'

  if (isLoading || (enabledServers.length === 0 && localHealthy)) {
    return <span className="truncate text-base font-semibold text-foreground">{LOCAL_SERVER_LABEL}</span>
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Switch server, current: ${selectedName}`}
          className={cn(
            'relative flex h-11 w-full min-w-0 items-center gap-2 rounded-full px-2 text-left text-sm text-foreground',
            'transition-colors hover:bg-accent/50',
            'focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          )}
        >
          <span className="relative flex shrink-0">
            {selectedServer ? (
              <Server className="size-4 shrink-0" aria-hidden="true" />
            ) : (
              <Laptop className="size-4 shrink-0" aria-hidden="true" />
            )}
            <OtherServersAttention servers={enabledServers} selectedServerId={effectiveSelectedServerId} />
          </span>
          <span className="min-w-0 flex-1 truncate text-base font-semibold">{selectedName}</span>
          {selectedServer ? (
            <ServerActivityIndicator serverId={selectedServer.id} />
          ) : (
            <LocalActivityIndicator />
          )}
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          {isSwitching && (
            <span
              data-switching-underline=""
              aria-hidden="true"
              className="absolute inset-x-2 bottom-1 h-0.5 animate-pulse rounded-full bg-foreground/30"
            />
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="z-[300] w-64">
        <ServerMenuItem
          name={LOCAL_SERVER_LABEL}
          serverId={LOCAL_OPENCODE_SERVER_ID}
          status={localStatusLabel}
          active={effectiveSelectedServerId === LOCAL_OPENCODE_SERVER_ID}
          local
          onSelect={() => onSelect(LOCAL_OPENCODE_SERVER_ID)}
        />
        {enabledServers.map((server) => (
          <ServerMenuItem
            key={server.id}
            name={server.name}
            serverId={server.id}
            status={serverStatusLabel(statusById[server.id], graceElapsed)}
            active={effectiveSelectedServerId === server.id}
            local={false}
            onSelect={() => onSelect(server.id)}
          />
        ))}
        <DropdownMenuSeparator />
        {hasOutage && (
          <>
            <DropdownMenuItem onSelect={() => void refetch()} className="gap-2">
              <RefreshCw className="size-4 shrink-0" />
              <span>Try Again</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => openTab('servers')} className="gap-2">
              <Pencil className="size-4 shrink-0" />
              <span>Edit Server…</span>
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuItem onSelect={() => openTab('servers')} className="gap-2">
          <Settings2 className="size-4 shrink-0" />
          <span>Manage Servers…</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
