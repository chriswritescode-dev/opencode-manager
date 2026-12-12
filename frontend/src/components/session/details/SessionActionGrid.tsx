import type { ReactNode } from 'react'
import { BellOff, BellRing, Download, GitFork, Mail, MailOpen, Minimize2, Pin, PinOff } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import type { SessionActions } from '../sessionActions'

export interface SessionActionGridProps {
  actions: SessionActions
  isChild: boolean
}

const TILE_CLASS =
  'flex min-h-11 flex-col items-center justify-center gap-1 rounded-xl border border-border bg-card px-2 py-3 text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'

interface ActionTileProps {
  icon: ReactNode
  label: string
  onClick: () => void
  pressed?: boolean
}

function ActionTile({ icon, label, onClick, pressed }: ActionTileProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      className={cn(TILE_CLASS, pressed && 'border-primary/40 bg-accent')}
    >
      {icon}
      <span>{label}</span>
    </button>
  )
}

export function SessionActionGrid({ actions, isChild }: SessionActionGridProps) {
  const lifecycle = actions.lifecycle

  return (
    <div className="grid grid-cols-3 gap-2">
      {!isChild && lifecycle.canPin && (
        <ActionTile
          icon={lifecycle.isPinned ? <PinOff aria-hidden="true" className="size-4" /> : <Pin aria-hidden="true" className="size-4" />}
          label={lifecycle.isPinned ? 'Unpin' : 'Pin'}
          onClick={lifecycle.togglePin}
          pressed={lifecycle.isPinned}
        />
      )}
      {!isChild && (
        <ActionTile
          icon={lifecycle.isUnread ? <MailOpen aria-hidden="true" className="size-4" /> : <Mail aria-hidden="true" className="size-4" />}
          label={lifecycle.isUnread ? 'Read' : 'Unread'}
          onClick={lifecycle.toggleUnread}
          pressed={lifecycle.isUnread}
        />
      )}
      {!isChild && (
        <ActionTile
          icon={lifecycle.isMuted ? <BellRing aria-hidden="true" className="size-4" /> : <BellOff aria-hidden="true" className="size-4" />}
          label={lifecycle.isMuted ? 'Unmute' : 'Mute'}
          onClick={lifecycle.toggleMuted}
          pressed={lifecycle.isMuted}
        />
      )}
      <ActionTile
        icon={<Minimize2 aria-hidden="true" className="size-4" />}
        label="Compact"
        onClick={actions.compact}
      />
      <ActionTile icon={<GitFork aria-hidden="true" className="size-4" />} label="Fork" onClick={actions.fork} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className={TILE_CLASS}>
            <Download aria-hidden="true" className="size-4" />
            <span>Export</span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" className="w-44">
          <DropdownMenuItem onSelect={() => void actions.exportMarkdown()}>Markdown</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void actions.exportJson()}>JSON</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void actions.share()}>Share</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
