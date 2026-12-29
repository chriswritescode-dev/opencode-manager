import { useEffect, useReducer, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ChartColumn, Phone, Settings, X } from 'lucide-react'
import { useSettingsDialog } from '@/hooks/useSettingsDialog'
import { useUsageDialog } from '@/hooks/useUsageDialog'
import { useSidebarServerSelection } from '@/hooks/useSidebarServerSelection'
import { useSttAvailability } from '@/hooks/useSTT'
import { parseRepoRoute, parseServerSessionRoute } from '@/lib/navigation'
import { cn } from '@/lib/utils'
import { useVoiceRequestStore } from '@/stores/voiceRequestStore'
import { DrawerSearchPill } from './DrawerSearchPill'
import { DrawerServerSwitcher } from './DrawerServerSwitcher'
import { DrawerSessionList } from './DrawerSessionList'
import { initialServerSwitchState, serverSwitchReducer } from './serverSwitch'

interface MobileSessionDrawerProps {
  isOpen: boolean
  progress: number
  onClose: () => void
  isDragging?: boolean
}

export function MobileSessionDrawer({ isOpen, progress, onClose, isDragging = false }: MobileSessionDrawerProps) {
  const navigate = useNavigate()
  const location = useLocation()
  const { open: openSettings } = useSettingsDialog()
  const { open: openUsage } = useUsageDialog()
  const sttAvailability = useSttAvailability()
  const requestVoice = useVoiceRequestStore((state) => state.request)
  const [selectedServerId, selectServer] = useSidebarServerSelection()
  const [switchState, dispatchSwitch] = useReducer(serverSwitchReducer, initialServerSwitchState)
  const [isSearching, setIsSearching] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const scale = 0.96 + 0.04 * progress

  useEffect(() => {
    if (switchState.status !== 'switching') return undefined
    const timer = setInterval(() => dispatchSwitch({ type: 'tick', now: Date.now() }), 500)
    return () => clearInterval(timer)
  }, [switchState.status])

  useEffect(() => {
    if (switchState.status !== 'reverted') return
    selectServer(switchState.from)
  }, [selectServer, switchState])

  useEffect(() => {
    if (isOpen) return
    setIsSearching(false)
    setSearchQuery('')
  }, [isOpen])

  const handleSelectServer = (serverId: string) => {
    if (serverId === selectedServerId) return
    dispatchSwitch({ type: 'select', from: selectedServerId, to: serverId, now: Date.now() })
    selectServer(serverId)
  }

  const closeSearch = () => {
    setIsSearching(false)
    setSearchQuery('')
  }

  const startCall = () => {
    requestVoice()
    const onSession = parseRepoRoute(location.pathname).sessionId !== null
      || parseServerSessionRoute(location.pathname) !== null
    if (onSession || location.pathname === '/') {
      onClose()
      return
    }
    navigate('/')
  }

  const canCall = sttAvailability.isEnabled && sttAvailability.isSupported

  return (
    <div
      role={isOpen ? 'dialog' : undefined}
      aria-modal={isOpen ? true : undefined}
      aria-label={isOpen ? 'Sessions' : undefined}
      aria-hidden={isOpen ? undefined : true}
      inert={!isOpen}
      data-state={isOpen ? 'open' : 'closed'}
      className="fixed inset-y-0 left-0 z-0 flex w-[min(78vw,400px)] touch-pan-y flex-col border-r border-border bg-background pt-safe"
      style={{
        transform: `scale(${scale})`,
        transformOrigin: 'left center',
        opacity: 0.6 + 0.4 * progress,
        transition: isDragging ? undefined : 'transform 200ms ease-out, opacity 200ms ease-out',
      }}
    >
      <div className="flex-1 touch-pan-y overflow-y-auto min-h-0">
        <div
          data-drawer-gesture={isSearching ? 'ignore' : undefined}
          className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-background/90 px-3 py-2 backdrop-blur-sm"
        >
          {!isSearching && (
            <div className="min-w-0 flex-1">
              <DrawerServerSwitcher switchState={switchState} onSelect={handleSelectServer} />
            </div>
          )}
          <DrawerSearchPill
            isOpen={isSearching}
            query={searchQuery}
            onOpen={() => setIsSearching(true)}
            onClose={closeSearch}
            onQueryChange={setSearchQuery}
          />
          {!isSearching && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close sessions"
              className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          )}
        </div>
        <DrawerSessionList
          search={searchQuery}
          isSearching={isSearching}
          switchState={switchState}
          onSwitchLoaded={() => dispatchSwitch({ type: 'loaded' })}
          onSwitchFailed={() => dispatchSwitch({ type: 'failed' })}
          onDismissNotice={() => dispatchSwitch({ type: 'dismiss' })}
        />
      </div>
      <div
        data-searching={isSearching ? 'true' : undefined}
        className={cn(
          'flex flex-shrink-0 flex-wrap items-center gap-2 border-t border-border bg-background px-4 py-3 pb-safe transition-opacity',
          isSearching && 'pointer-events-none opacity-40',
        )}
      >
        <button
          type="button"
          onClick={() => navigate('/')}
          className="flex h-11 min-w-28 flex-1 items-center justify-center whitespace-nowrap rounded-full bg-accent px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted"
        >
          New Session
        </button>
        <div className="flex items-center rounded-full border border-border p-1">
          {canCall && (
            <button
              type="button"
              onClick={startCall}
              aria-label="Call"
              title="Start voice conversation"
              className="flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <Phone className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={openUsage}
            aria-label="Usage"
            title="Usage"
            className="flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ChartColumn className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={openSettings}
            aria-label="Settings"
            className="flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Settings className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  )
}
