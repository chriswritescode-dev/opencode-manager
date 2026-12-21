import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { ActivitySpinner } from '@/components/ui/activity-spinner'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { DeleteSessionDialog } from '@/components/session/DeleteSessionDialog'
import { useMobileDrawer } from '@/hooks/useMobileDrawer'
import { useSessionLifecycleActions } from '@/hooks/useSessionLifecycleActions'
import { useSessionPickerNavigation } from '@/hooks/useSessionPickerNavigation'
import { sessionRowIndicator } from '@/stores/sessionAttentionStore'
import { cn } from '@/lib/utils'
import { formatPeekTimestamp, projectTileFor } from './drawerRowFormat'
import type { DrawerSessionEntry } from './useDrawerSessions'

const LONG_PRESS_MS = 500
const LONG_PRESS_TOLERANCE_PX = 8

interface DrawerSessionRowProps {
  entry: DrawerSessionEntry
  projectNames: readonly string[]
  isCurrent: boolean
  peekOffset: number
  serverLabel?: string
}

export function DrawerSessionRow({ entry, projectNames, isCurrent, peekOffset, serverLabel }: DrawerSessionRowProps) {
  const { close } = useMobileDrawer()
  const navigation = useSessionPickerNavigation({ mode: 'replace', onClose: close })
  const lifecycle = useSessionLifecycleActions(entry.session, entry.serverId)
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pressStart = useRef<{ x: number; y: number } | null>(null)
  const suppressClickUntil = useRef(0)

  const clearPressTimer = () => {
    if (pressTimer.current === null) return
    clearTimeout(pressTimer.current)
    pressTimer.current = null
  }

  useEffect(() => clearPressTimer, [])

  const openMenu = () => {
    clearPressTimer()
    suppressClickUntil.current = Date.now() + 800
    setIsMenuOpen(true)
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    clearPressTimer()
    pressStart.current = { x: event.clientX, y: event.clientY }
    pressTimer.current = setTimeout(() => {
      pressTimer.current = null
      suppressClickUntil.current = Date.now() + 800
      setIsMenuOpen(true)
    }, LONG_PRESS_MS)
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = pressStart.current
    if (!start) return
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > LONG_PRESS_TOLERANCE_PX) {
      clearPressTimer()
    }
  }

  const handlePointerEnd = () => {
    pressStart.current = null
    clearPressTimer()
  }

  const handleContextMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    openMenu()
  }

  const handleSelect = () => {
    if (Date.now() < suppressClickUntil.current) return
    if (entry.repo) {
      navigation.onSelectSession(entry.session, entry.repo)
      return
    }
    navigation.onSelectRemoteSession(entry.session, entry.serverId)
  }

  const handleDelete = () => {
    setIsDeleteOpen(false)
    void lifecycle.remove().catch(() => undefined)
  }

  const tile = projectTileFor(entry.projectName, projectNames)
  const indicator = sessionRowIndicator({
    needsInput: entry.needsInput,
    running: entry.running,
    unread: entry.unread,
  })
  const title = entry.session.title || 'Untitled Session'

  return (
    <div className="group/row relative overflow-hidden">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 flex w-14 items-center pl-4 text-xs tabular-nums text-muted-foreground"
      >
        {formatPeekTimestamp(entry.activityAt, Date.now())}
      </span>
      <button
        type="button"
        onClick={handleSelect}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onPointerLeave={handlePointerEnd}
        onContextMenu={handleContextMenu}
        aria-current={isCurrent ? 'page' : undefined}
        className={cn(
          'relative flex min-h-11 w-full items-center gap-3 bg-background px-3 py-1.5 text-left',
          peekOffset === 0 && 'transition-transform duration-150 ease-out',
          'pointer-fine:group-hover/row:translate-x-14',
          isCurrent && 'bg-accent',
        )}
        style={peekOffset > 0 ? { transform: `translateX(${peekOffset}px)` } : undefined}
      >
        <span
          title={entry.projectName}
          className={cn(
            'flex size-5 shrink-0 items-center justify-center rounded-md text-2xs font-semibold uppercase',
            tile.toneClass,
          )}
        >
          {tile.initials}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block overflow-hidden whitespace-nowrap text-sm leading-tight text-foreground [mask-image:linear-gradient(to_right,black_calc(100%_-_20px),transparent)]">
            {title}
          </span>
          <span className="mt-0.5 block truncate text-xs leading-tight">
            {serverLabel ? (
              <>
                <span className="text-highlight">{entry.projectName}</span>
                <span className="text-muted-foreground"> · {serverLabel}</span>
              </>
            ) : (
              <span className="text-muted-foreground">{entry.projectName}</span>
            )}
          </span>
        </span>
        {indicator === 'needs-input' && (
          <span role="img" aria-label="Needs input" className="size-2 shrink-0 rounded-full bg-warning" />
        )}
        {indicator === 'running' && (
          <span role="img" aria-label="Running" className="shrink-0 text-info">
            <ActivitySpinner />
          </span>
        )}
        {indicator === 'unread' && (
          <span role="img" aria-label="Unread" className="size-2 shrink-0 rounded-full bg-info" />
        )}
      </button>
      <DropdownMenu open={isMenuOpen} onOpenChange={setIsMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`Actions for ${title}`} className="sr-only" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {lifecycle.canPin && (
            <DropdownMenuItem onSelect={lifecycle.togglePin}>
              {lifecycle.isPinned ? 'Unpin' : 'Pin'}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={lifecycle.toggleUnread}>
            {lifecycle.isUnread ? 'Mark read' : 'Mark unread'}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={lifecycle.toggleMuted}>
            {lifecycle.isMuted ? 'Unmute' : 'Mute'}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={lifecycle.toggleHidden}>
            {lifecycle.isHidden ? 'Unhide' : 'Hide'}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void lifecycle.toggleArchived().catch(() => undefined)}>
            {lifecycle.isArchived ? 'Unarchive' : 'Archive'}
          </DropdownMenuItem>
          <DropdownMenuItem className="text-destructive" onSelect={() => setIsDeleteOpen(true)}>
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DeleteSessionDialog
        open={isDeleteOpen}
        onOpenChange={setIsDeleteOpen}
        onConfirm={handleDelete}
        onCancel={() => setIsDeleteOpen(false)}
      />
    </div>
  )
}
