import { useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { DeleteSessionDialog } from './DeleteSessionDialog'
import { ContextUsageRing } from './ContextUsageRing'
import type { SessionActions } from './sessionActions'

export interface SessionMoreMenuProps {
  actions: SessionActions
  sessionID: string
  directory?: string
  revertMessageID?: string
  isChild: boolean
  onDeleted?: () => void
}

export function SessionMoreMenu({
  actions,
  sessionID,
  directory,
  revertMessageID,
  isChild,
  onDeleted,
}: SessionMoreMenuProps) {
  const [deleteOpen, setDeleteOpen] = useState(false)
  const lifecycle = actions.lifecycle

  const handleDelete = () => {
    setDeleteOpen(false)
    void lifecycle
      .remove()
      .then(() => onDeleted?.())
      .catch(() => undefined)
  }

  return (
    <>
      <DropdownMenu>
        <ContextUsageRing sessionID={sessionID} directory={directory} revertMessageID={revertMessageID}>
          {(descriptionId) => (
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Session actions"
                aria-describedby={descriptionId}
                className="flex size-11 items-center justify-center rounded-full text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <MoreHorizontal aria-hidden="true" className="size-5" />
              </button>
            </DropdownMenuTrigger>
          )}
        </ContextUsageRing>
        <DropdownMenuContent align="end" className="w-52">
          {!isChild && lifecycle.canPin && (
            <DropdownMenuItem onSelect={lifecycle.togglePin}>
              {lifecycle.isPinned ? 'Unpin' : 'Pin'}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={actions.rename}>Rename</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void lifecycle.copyId().catch(() => undefined)}>
            Copy Session ID
          </DropdownMenuItem>
          {!isChild && (
            <>
              <DropdownMenuItem onSelect={lifecycle.toggleUnread}>
                {lifecycle.isUnread ? 'Mark read' : 'Mark unread'}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={lifecycle.toggleMuted}>
                {lifecycle.isMuted ? 'Unmute' : 'Mute'}
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={actions.compact}>Compact</DropdownMenuItem>
          <DropdownMenuItem onSelect={actions.fork}>Fork</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void actions.exportMarkdown()}>Export</DropdownMenuItem>
          <DropdownMenuItem onSelect={actions.openMedia}>Media</DropdownMenuItem>
          <DropdownMenuItem onSelect={actions.openInfo}>Session Info</DropdownMenuItem>
          {!isChild && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void lifecycle.toggleArchived().catch(() => undefined)}>
                {lifecycle.isArchived ? 'Unarchive' : 'Archive'}
              </DropdownMenuItem>
              <DropdownMenuItem className="text-destructive" onSelect={() => setDeleteOpen(true)}>
                Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {!isChild && (
        <DeleteSessionDialog
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          onConfirm={handleDelete}
          onCancel={() => setDeleteOpen(false)}
        />
      )}
    </>
  )
}
