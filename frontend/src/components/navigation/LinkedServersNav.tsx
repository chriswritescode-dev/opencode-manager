import { Check, ChevronDown, Laptop, Server, Settings2 } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import {
  LOCAL_OPENCODE_SERVER_ID,
  type OpenCodeServer,
  type OpenCodeServerStatus,
} from '@opencode-manager/shared/schemas'
import { useOpenCodeServers, useOpenCodeServerStatuses } from '@/hooks/useOpenCodeServers'
import { useLocalActivityState, useServerActivityState } from '@/hooks/useActiveWork'
import { useSettingsDialog } from '@/hooks/useSettingsDialog'
import { useSidebarServerSelection } from '@/hooks/useSidebarServerSelection'
import { useLastSessionStore } from '@/stores/lastSessionStore'
import { getServerSessionPath } from '@/lib/navigation'
import { ActivityStateIndicator } from '@/components/activity/ActivityStateIndicator'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

const LOCAL_SERVER_LABEL = 'OC Manager'

type LinkedServersVariant = 'sidebar' | 'rail' | 'header'

interface LinkedServersNavProps {
  /** `sidebar` renders the full-width trigger row, `rail` the collapsed icon button, `header` a compact page-header trigger. */
  variant?: LinkedServersVariant
}

type ActivityState = 'needs-input' | 'running' | null

function ServerConnectionDot({ connected }: { connected: boolean }) {
  const label = connected ? 'Connected' : 'Disconnected'

  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn('h-2 w-2 shrink-0 rounded-full', connected ? 'bg-success' : 'bg-muted-foreground/40')}
    />
  )
}

function LocalActivityIndicator() {
  const activity = useLocalActivityState()

  return <ActivityStateIndicator state={activity} />
}

function ServerActivityIndicator({ serverId }: { serverId: string }) {
  const activity = useServerActivityState(serverId)

  return <ActivityStateIndicator state={activity} />
}

function AttentionDot({ activity, label }: { activity: ActivityState; label: string }) {
  if (activity === null) return null

  const needsInput = activity === 'needs-input'

  return (
    <span
      role="img"
      aria-label={needsInput ? `${label} needs input` : `${label} is running`}
      className={cn(
        'absolute inset-0 rounded-full',
        needsInput ? 'z-[2] bg-warning' : 'z-[1] bg-info',
      )}
    />
  )
}

function LocalAttentionDot() {
  const activity = useLocalActivityState()

  return <AttentionDot activity={activity} label={LOCAL_SERVER_LABEL} />
}

function ServerAttentionDot({ server }: { server: OpenCodeServer }) {
  const activity = useServerActivityState(server.id)

  return <AttentionDot activity={activity} label={server.name} />
}

function OtherServersAttention({
  servers,
  selectedServerId,
}: {
  servers: OpenCodeServer[]
  selectedServerId: string
}) {
  const otherServers = servers.filter((server) => server.id !== selectedServerId)
  const showLocal = selectedServerId !== LOCAL_OPENCODE_SERVER_ID

  if (!showLocal && otherServers.length === 0) return null

  return (
    <span className="pointer-events-none absolute -right-0.5 -top-0.5 h-2 w-2">
      {showLocal && <LocalAttentionDot />}
      {otherServers.map((server) => (
        <ServerAttentionDot key={server.id} server={server} />
      ))}
    </span>
  )
}

function LocalServerMenuItem({ active, onSelect }: { active: boolean; onSelect: () => void }) {
  const activity = useLocalActivityState()

  return (
    <DropdownMenuItem
      onSelect={onSelect}
      aria-current={active ? 'true' : undefined}
      className="gap-2"
    >
      <Laptop className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{LOCAL_SERVER_LABEL}</span>
      <ActivityStateIndicator state={activity} />
      {active && <Check className="h-4 w-4 shrink-0" />}
    </DropdownMenuItem>
  )
}

function LinkedServerMenuItem({
  server,
  active,
  connected,
  onSelect,
}: {
  server: OpenCodeServer
  active: boolean
  connected: boolean
  onSelect: () => void
}) {
  const activity = useServerActivityState(server.id)

  return (
    <DropdownMenuItem
      onSelect={onSelect}
      aria-current={active ? 'true' : undefined}
      className="gap-2"
    >
      <Server className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{server.name}</span>
      <ActivityStateIndicator state={activity} />
      <ServerConnectionDot connected={connected} />
      {active && <Check className="h-4 w-4 shrink-0" />}
    </DropdownMenuItem>
  )
}

function LinkedServersMenuContent({
  servers,
  selectedServerId,
  statusById,
  onSelect,
}: {
  servers: OpenCodeServer[]
  selectedServerId: string
  statusById: Record<string, OpenCodeServerStatus>
  onSelect: (serverId: string) => void
}) {
  const { openTab } = useSettingsDialog()

  return (
    <DropdownMenuContent align="start" className="z-[300] w-56">
      <LocalServerMenuItem
        active={selectedServerId === LOCAL_OPENCODE_SERVER_ID}
        onSelect={() => onSelect(LOCAL_OPENCODE_SERVER_ID)}
      />
      {servers.map((server) => (
        <LinkedServerMenuItem
          key={server.id}
          server={server}
          active={selectedServerId === server.id}
          connected={statusById[server.id]?.connected ?? false}
          onSelect={() => onSelect(server.id)}
        />
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => openTab('servers')} className="gap-2">
        <Settings2 className="h-4 w-4 shrink-0" />
        <span>Manage servers…</span>
      </DropdownMenuItem>
    </DropdownMenuContent>
  )
}

/**
 * The server switcher. The trigger names the selected server and opens a menu that changes which
 * server's projects and sessions the sidebar lists; selecting never navigates. Hidden when no
 * linked server is enabled.
 */
export function LinkedServersNav({ variant = 'sidebar' }: LinkedServersNavProps) {
  const { servers, isLoading } = useOpenCodeServers()
  const { statusById } = useOpenCodeServerStatuses()
  const [selectedServerId, selectServer] = useSidebarServerSelection()
  const enabledServers = servers.filter((server) => server.enabled)

  if (isLoading || enabledServers.length === 0) {
    return null
  }

  if (variant === 'sidebar') {
    return (
      <SidebarServerList
        servers={enabledServers}
        selectedServerId={selectedServerId}
        statusById={statusById}
        onSelect={selectServer}
      />
    )
  }

  const selectedServer = enabledServers.find((server) => server.id === selectedServerId)
  const localActive = selectedServerId === LOCAL_OPENCODE_SERVER_ID
  const selectedName = localActive ? LOCAL_SERVER_LABEL : selectedServer?.name ?? LOCAL_SERVER_LABEL
  const isRail = variant === 'rail'
  const connectionConnected = statusById[selectedServerId]?.connected ?? false

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Switch server, current: ${selectedName}`}
          className={cn(
            'flex items-center rounded-md text-sm text-foreground transition-colors duration-150',
            'hover:bg-accent/50',
            'focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
            isRail && 'mx-auto h-9 w-9 justify-center',
            variant === 'header' && 'h-8 min-w-0 max-w-[45vw] gap-2 px-2 sm:max-w-xs',
          )}
        >
          <span className="relative flex shrink-0">
            {localActive ? <Laptop className="h-4 w-4" /> : <Server className="h-4 w-4" />}
            <OtherServersAttention servers={enabledServers} selectedServerId={selectedServerId} />
          </span>
          {!isRail && <span className="min-w-0 flex-1 truncate text-left">{selectedName}</span>}
          {!isRail &&
            (localActive ? (
              <LocalActivityIndicator />
            ) : (
              <ServerActivityIndicator serverId={selectedServerId} />
            ))}
          {!isRail && !localActive && <ServerConnectionDot connected={connectionConnected} />}
          {!isRail && <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
        </button>
      </DropdownMenuTrigger>
      <LinkedServersMenuContent
        servers={enabledServers}
        selectedServerId={selectedServerId}
        statusById={statusById}
        onSelect={selectServer}
      />
    </DropdownMenu>
  )
}

function SidebarServerRow({
  icon,
  name,
  active,
  activity,
  connectionConnected,
  onSelect,
}: {
  icon: React.ReactNode
  name: string
  active: boolean
  activity: ActivityState
  connectionConnected?: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active ? 'true' : undefined}
      className={cn(
        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors duration-150',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        active
          ? 'bg-accent text-foreground'
          : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
      )}
    >
      <span className="relative flex shrink-0">
        {icon}
        {!active && activity !== null && (
          <span
            role="img"
            aria-label={activity === 'needs-input' ? `${name} needs input` : `${name} is running`}
            className={cn(
              'absolute inset-0 rounded-full',
              activity === 'needs-input' ? 'z-[2] bg-warning' : 'z-[1] bg-info',
            )}
          />
        )}
      </span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <ActivityStateIndicator state={activity} />
      {connectionConnected !== undefined && <ServerConnectionDot connected={connectionConnected} />}
      {active && <Check className="h-4 w-4 shrink-0 text-foreground" />}
    </button>
  )
}

function SidebarServerActivityRow({
  server,
  active,
  connected,
  onSelect,
}: {
  server: OpenCodeServer
  active: boolean
  connected: boolean
  onSelect: () => void
}) {
  const activity = useServerActivityState(server.id)

  return (
    <SidebarServerRow
      icon={<Server className="h-4 w-4" />}
      name={server.name}
      active={active}
      activity={activity}
      connectionConnected={connected}
      onSelect={onSelect}
    />
  )
}

function SidebarServerList({
  servers,
  selectedServerId,
  statusById,
  onSelect,
}: {
  servers: OpenCodeServer[]
  selectedServerId: string
  statusById: Record<string, OpenCodeServerStatus>
  onSelect: (serverId: string) => void
}) {
  const { openTab } = useSettingsDialog()
  const localActivity = useLocalActivityState()
  const navigate = useNavigate()
  const getLastSession = useLastSessionStore((state) => state.getLastSession)

  const handleSelectServer = (serverId: string) => {
    onSelect(serverId)
    if (serverId === LOCAL_OPENCODE_SERVER_ID) return
    const last = getLastSession(serverId)
    if (last) {
      navigate(getServerSessionPath(serverId, last.sessionId))
    }
  }

  return (
    <nav aria-label="Servers" className="flex flex-col gap-0.5">
      <SidebarServerRow
        icon={<Laptop className="h-4 w-4" />}
        name={LOCAL_SERVER_LABEL}
        active={selectedServerId === LOCAL_OPENCODE_SERVER_ID}
        activity={localActivity}
        onSelect={() => handleSelectServer(LOCAL_OPENCODE_SERVER_ID)}
      />
      {servers.map((server) => (
        <SidebarServerActivityRow
          key={server.id}
          server={server}
          active={selectedServerId === server.id}
          connected={statusById[server.id]?.connected ?? false}
          onSelect={() => handleSelectServer(server.id)}
        />
      ))}
      <button
        type="button"
        onClick={() => openTab('servers')}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground transition-colors duration-150 hover:bg-accent/50 hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        <Settings2 className="h-4 w-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate">Manage servers…</span>
      </button>
    </nav>
  )
}
