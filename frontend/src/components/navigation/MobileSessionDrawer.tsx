import { useNavigate } from 'react-router-dom'
import { Settings, X } from 'lucide-react'
import { useSettingsDialog } from '@/hooks/useSettingsDialog'
import { DrawerSessionList } from './DrawerSessionList'

interface MobileSessionDrawerProps {
  isOpen: boolean
  progress: number
  onClose: () => void
}

export function MobileSessionDrawer({ isOpen, progress, onClose }: MobileSessionDrawerProps) {
  const navigate = useNavigate()
  const { open: openSettings } = useSettingsDialog()
  const scale = 0.96 + 0.04 * progress

  return (
    <div
      role={isOpen ? 'dialog' : undefined}
      aria-modal={isOpen ? true : undefined}
      aria-label={isOpen ? 'Sessions' : undefined}
      aria-hidden={isOpen ? undefined : true}
      inert={!isOpen}
      data-state={isOpen ? 'open' : 'closed'}
      className="fixed inset-y-0 left-0 z-0 flex w-[min(78vw,400px)] touch-pan-y flex-col border-r border-border bg-background pt-safe"
      style={{ transform: `scale(${scale})`, transformOrigin: 'left center', opacity: 0.6 + 0.4 * progress }}
    >
      <div className="flex-1 overflow-y-auto min-h-0">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border bg-background/90 px-4 py-2 backdrop-blur-sm">
          <h2 className="truncate text-base font-semibold text-foreground">Sessions</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sessions"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <DrawerSessionList />
      </div>
      <div className="flex flex-shrink-0 items-center gap-2 border-t border-border bg-background px-4 py-3 pb-safe">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="flex h-11 flex-1 items-center justify-center rounded-full bg-accent px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted"
        >
          New Session
        </button>
        <div className="flex items-center rounded-full border border-border p-1">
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
